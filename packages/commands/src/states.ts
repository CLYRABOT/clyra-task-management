import { schema } from "@clyra/db";
import { newId, WORKFLOW_STATE_TYPES } from "@clyra/domain";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "./audit.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedState, toSyncedTeam } from "./models.ts";
import { authorize, loadActor, teamRowGroups } from "./policy.ts";
import { appendSyncActions, groups, type PendingAction } from "./sync.ts";
import { parse } from "./validate.ts";

const color = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color like #4f46e5");
const stateName = z.string().trim().min(1, "Required").max(32, "At most 32 characters");

const createStateSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  name: stateName,
  type: z.enum(WORKFLOW_STATE_TYPES),
  color,
});
const updateStateSchema = z
  .object({ name: stateName, color, position: z.number().int().min(0).max(1000) })
  .partial();

async function lockState(tx: Tx, workspaceId: string, stateId: string) {
  const [s] = await tx
    .select()
    .from(schema.workflowState)
    .where(
      and(eq(schema.workflowState.id, stateId), eq(schema.workflowState.workspaceId, workspaceId)),
    )
    .for("update");
  if (!s) throw new CommandError("not_found", "Status not found");
  return s;
}

export async function createWorkflowState(
  ctx: CommandContext,
  workspaceId: string,
  input: z.input<typeof createStateSchema>,
) {
  const data = parse(createStateSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    authorize(actor, "workflow.manage", { teamId: data.teamId });
    const [last] = await tx
      .select({ max: sql<number | null>`max(${schema.workflowState.position})` })
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, data.teamId));
    const [state] = await tx
      .insert(schema.workflowState)
      .values({ ...data, workspaceId, position: (last?.max ?? -1) + 1 })
      .returning();
    if (!state) throw new Error("insert failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.workflowState,
          modelId: state.id,
          action: "I",
          syncGroups: [groups.team(state.teamId)],
          data: toSyncedState(state),
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedState(state);
  });
}

export async function updateWorkflowState(
  ctx: CommandContext,
  workspaceId: string,
  stateId: string,
  input: z.input<typeof updateStateSchema>,
) {
  const patch = parse(updateStateSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    const prev = await lockState(tx, workspaceId, stateId);
    authorize(actor, "workflow.manage", { teamId: prev.teamId });
    if (Object.keys(patch).length === 0) return toSyncedState(prev);
    const [state] = await tx
      .update(schema.workflowState)
      .set(patch)
      .where(eq(schema.workflowState.id, stateId))
      .returning();
    if (!state) throw new Error("update failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.workflowState,
          modelId: stateId,
          action: "U",
          syncGroups: [groups.team(state.teamId)],
          data: patch,
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedState(state);
  });
}

/** Issues in the deleted status move to `replacementStateId` (same team). A team keeps ≥ 1 status. */
export async function deleteWorkflowState(
  ctx: CommandContext,
  workspaceId: string,
  stateId: string,
  input: { replacementStateId: string },
) {
  const { replacementStateId } = parse(z.object({ replacementStateId: z.uuid() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    const prev = await lockState(tx, workspaceId, stateId);
    authorize(actor, "workflow.manage", { teamId: prev.teamId });
    const states = await tx
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, prev.teamId))
      .orderBy(asc(schema.workflowState.position));
    if (states.length <= 1)
      throw new CommandError("validation", "A team needs at least one status");
    const replacement = states.find((s) => s.id === replacementStateId && s.id !== stateId);
    if (!replacement)
      throw new CommandError(
        "validation",
        "Pick another status from this team",
        "replacementStateId",
      );

    const now = new Date();
    const moved = await tx
      .update(schema.issue)
      .set({ stateId: replacement.id, updatedAt: now })
      .where(eq(schema.issue.stateId, stateId))
      .returning({ id: schema.issue.id, deletedAt: schema.issue.deletedAt });
    await tx.delete(schema.workflowState).where(eq(schema.workflowState.id, stateId));
    const g = [groups.team(prev.teamId)];
    const actions: PendingAction[] = [
      ...moved
        .filter((i) => i.deletedAt === null)
        .map((i) => ({
          model: MODELS.issue,
          modelId: i.id,
          action: "U" as const,
          syncGroups: g,
          data: { stateId: replacement.id, updatedAt: now.toISOString() },
        })),
      { model: MODELS.workflowState, modelId: stateId, action: "D", syncGroups: g },
    ];
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
  });
}

const updateTeamSchema = z
  .object({
    name: z.string().trim().min(2, "At least 2 characters").max(48, "At most 48 characters"),
    icon: z.string().max(32).nullable(),
    color: color.nullable(),
    autoCloseParent: z.boolean(),
    autoCloseChildren: z.boolean(),
  })
  .partial();

export async function updateTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: z.input<typeof updateTeamSchema>,
) {
  const patch = parse(updateTeamSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    authorize(actor, "team.manage", { teamId });
    const [team] = await tx
      .update(schema.team)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    if (Object.keys(patch).length)
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.team,
            modelId: teamId,
            action: "U",
            syncGroups: teamRowGroups(team),
            data: patch,
          },
        ],
        ctx.clientTxId ?? null,
      );
    return toSyncedTeam(team);
  });
}

/** Add someone to a team. Emits a group change so their open sessions start receiving it. */
export async function addTeamMember(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { principalId: string },
) {
  const { principalId } = parse(z.object({ principalId: z.uuid() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    authorize(actor, "team.manage", { teamId });
    await loadActor(tx, workspaceId, principalId); // must be a workspace member
    const [existing] = await tx
      .select({ id: schema.teamMember.id })
      .from(schema.teamMember)
      .where(
        and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, principalId)),
      );
    if (existing) return;
    const [tm] = await tx
      .insert(schema.teamMember)
      .values({ id: newId(), teamId, principalId, workspaceId })
      .returning();
    if (!tm) throw new Error("insert failed");
    await audit(tx, ctx, workspaceId, "team.member_added", { teamId, principalId });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        groupChange(principalId, teamId),
        {
          model: MODELS.teamMember,
          modelId: tm.id,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: { id: tm.id, workspaceId, teamId, principalId },
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export async function removeTeamMember(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { principalId: string },
) {
  const { principalId } = parse(z.object({ principalId: z.uuid() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    if (principalId !== ctx.principalId) authorize(actor, "team.manage", { teamId });
    const [tm] = await tx
      .delete(schema.teamMember)
      .where(
        and(
          eq(schema.teamMember.teamId, teamId),
          eq(schema.teamMember.principalId, principalId),
          eq(schema.teamMember.workspaceId, workspaceId),
        ),
      )
      .returning();
    if (!tm) throw new CommandError("not_found", "Not a member of this team");
    await audit(tx, ctx, workspaceId, "team.member_removed", { teamId, principalId });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.teamMember,
          modelId: tm.id,
          action: "D",
          syncGroups: [groups.team(teamId)],
        },
        groupChange(principalId, teamId),
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/**
 * "G" action: tells every open session of `principalId` to recompute its sync groups. The data
 * is a hint; the sync server recomputes visibility from the database.
 */
export function groupChange(principalId: string, teamId: string): PendingAction {
  return {
    model: "group",
    modelId: teamId,
    action: "G",
    syncGroups: [groups.user(principalId)],
    data: { teamId },
  };
}
