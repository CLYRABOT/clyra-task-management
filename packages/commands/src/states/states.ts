import { type Database, schema } from "@clyra/db";
import {
  newId,
  TEAM_JOIN_POLICIES,
  TEAM_MEMBER_ROLES,
  TEAM_PERMISSIONS,
  type TeamMemberRole,
  teamDescendants,
  teamKeySchema,
  WORKFLOW_STATE_TYPES,
} from "@clyra/domain";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit/index.ts";
import { updateIssue } from "../issues/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedState, toSyncedTeam } from "../shared/models.ts";
import { authorize, can, loadActor, restrictedFor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import {
  requireParentMembership,
  restrictedSubTeamIds,
  teamNodes,
} from "../team-hierarchy/index.ts";

const color = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color like #4f46e5");
const stateName = z.string().trim().min(1, "Required").max(32, "At most 32 characters");

/** Triage (IS54) isn't built yet: a triage status would hide its issues from every list. */
const creatableTypes = WORKFLOW_STATE_TYPES.filter((t) => t !== "triage");

const createStateSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  name: stateName,
  type: z.enum(creatableTypes, "Pick backlog, unstarted, started, completed or canceled"),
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
    const actor = await loadActor(tx, workspaceId, ctx);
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
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockState(tx, workspaceId, stateId);
    authorize(actor, "workflow.manage", { teamId: prev.teamId });
    if (Object.keys(patch).length === 0) return toSyncedState(prev);
    const { position, ...fields } = patch;
    const g = [groups.team(prev.teamId)];
    const actions: PendingAction[] = [];
    if (Object.keys(fields).length) {
      await tx.update(schema.workflowState).set(fields).where(eq(schema.workflowState.id, stateId));
      actions.push({
        model: MODELS.workflowState,
        modelId: stateId,
        action: "U",
        syncGroups: g,
        data: fields,
      });
    }
    if (position !== undefined)
      for (const moved of await moveState(tx, prev.teamId, stateId, position))
        actions.push({
          model: MODELS.workflowState,
          modelId: moved.id,
          action: "U",
          syncGroups: g,
          data: { position: moved.position },
        });
    if (actions.length)
      await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    const [state] = await tx
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.id, stateId));
    if (!state) throw new Error("update failed");
    return toSyncedState(state);
  });
}

/**
 * Put a status at `position` in its team's order and renumber the team's statuses 0…n-1, so no
 * two share a position (a position past the end means last). Returns the statuses that changed.
 */
async function moveState(tx: Tx, teamId: string, stateId: string, position: number) {
  const states = await tx
    .select({ id: schema.workflowState.id, position: schema.workflowState.position })
    .from(schema.workflowState)
    .where(eq(schema.workflowState.teamId, teamId))
    .orderBy(asc(schema.workflowState.position), asc(schema.workflowState.id))
    .for("update");
  const order = states.filter((s) => s.id !== stateId).map((s) => s.id);
  order.splice(Math.min(position, order.length), 0, stateId);
  const changed: { id: string; position: number }[] = [];
  for (const [i, id] of order.entries()) {
    if (states.find((s) => s.id === id)?.position === i) continue;
    await tx
      .update(schema.workflowState)
      .set({ position: i })
      .where(eq(schema.workflowState.id, id));
    changed.push({ id, position: i });
  }
  return changed;
}

/**
 * Issues in the deleted status move to `replacementStateId` (same team) the way a person moving
 * them would (IS7): lifecycle dates, history, SLAs, cycles and close rules all follow. Every
 * category keeps at least one status, since the close rules and reports rely on each one.
 */
export async function deleteWorkflowState(
  ctx: CommandContext,
  workspaceId: string,
  stateId: string,
  input: { replacementStateId: string },
) {
  const { replacementStateId } = parse(z.object({ replacementStateId: z.uuid() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockState(tx, workspaceId, stateId);
    authorize(actor, "workflow.manage", { teamId: prev.teamId });
    const states = await tx
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, prev.teamId))
      .orderBy(asc(schema.workflowState.position));
    if (states.length <= 1)
      throw new CommandError("validation", "A team needs at least one status");
    if (prev.type !== "triage" && !states.some((s) => s.id !== stateId && s.type === prev.type))
      throw new CommandError(
        "validation",
        "This is the last status of its kind: add another one before deleting it",
      );
    const replacement = states.find((s) => s.id === replacementStateId && s.id !== stateId);
    if (!replacement)
      throw new CommandError(
        "validation",
        "Pick another status from this team",
        "replacementStateId",
      );

    // Sub-teams sharing this workflow (T22) have issues here too, so match on the status alone.
    const inState = await tx
      .select({
        id: schema.issue.id,
        deletedAt: schema.issue.deletedAt,
        archivedAt: schema.issue.archivedAt,
      })
      .from(schema.issue)
      .where(eq(schema.issue.stateId, stateId));
    const inner: CommandContext = { ...ctx, db: tx as unknown as Database };
    for (const issue of inState)
      if (!issue.deletedAt && !issue.archivedAt)
        await updateIssue(inner, workspaceId, issue.id, { stateId: replacement.id });
    // Deleted and archived issues aren't on anyone's screen; they only need a status that exists.
    await tx
      .update(schema.issue)
      .set({ stateId: replacement.id })
      .where(eq(schema.issue.stateId, stateId));
    await tx.delete(schema.workflowState).where(eq(schema.workflowState.id, stateId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.workflowState,
          modelId: stateId,
          action: "D",
          syncGroups: [groups.team(prev.teamId)],
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

const updateTeamSchema = z
  .object({
    name: z.string().trim().min(2, "At least 2 characters").max(48, "At most 48 characters"),
    key: teamKeySchema,
    description: z
      .string()
      .trim()
      .max(500, "At most 500 characters")
      .nullable()
      .transform((v) => v || null),
    icon: z.string().max(32).nullable(),
    color: color.nullable(),
    autoCloseParent: z.boolean(),
    autoCloseChildren: z.boolean(),
    joinPolicy: z.enum(TEAM_JOIN_POLICIES),
    memberManage: z.enum(TEAM_PERMISSIONS),
    settingsManage: z.enum(TEAM_PERMISSIONS),
  })
  .partial();

/** Day-to-day settings follow the team's settings permission; the rest is owners' and admins'. */
const WORKFLOW_FIELDS = new Set(["autoCloseParent", "autoCloseChildren"]);

export async function updateTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: z.input<typeof updateTeamSchema>,
) {
  const patch = parse(updateTeamSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const onlyWorkflow = Object.keys(patch).every((k) => WORKFLOW_FIELDS.has(k));
    authorize(actor, onlyWorkflow ? "workflow.manage" : "team.manage", { teamId });
    if (patch.joinPolicy === "open") {
      const [current] = await tx
        .select({ private: schema.team.private })
        .from(schema.team)
        .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)));
      if (current?.private)
        throw new CommandError("validation", "Private teams are invite-only", "joinPolicy");
    }
    const [prev] = await tx
      .select()
      .from(schema.team)
      .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
      .for("update");
    if (!prev) throw new CommandError("not_found", "Team not found");
    const set: Partial<typeof schema.team.$inferInsert> = { ...patch };
    if (patch.key !== undefined && patch.key !== prev.key) {
      await refuseTakenKey(tx, workspaceId, patch.key, teamId);
      // The old key keeps resolving (old links, mentions); taking a key back drops it from the list.
      set.previousKeys = [...new Set([...prev.previousKeys, prev.key])].filter(
        (k) => k !== patch.key,
      );
    } else delete set.key;
    const [team] = await tx
      .update(schema.team)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
      (k) => prev[k] !== team[k],
    );
    if (changed.length)
      await audit(tx, ctx, workspaceId, "team.updated", {
        teamId,
        from: Object.fromEntries(changed.map((k) => [k, prev[k]])),
        to: Object.fromEntries(changed.map((k) => [k, team[k]])),
      });
    if (changed.length)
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
            data: {
              ...Object.fromEntries(changed.map((k) => [k, team[k]])),
              ...(set.previousKeys && { previousKeys: team.previousKeys }),
            },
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
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.members", { teamId });
    await loadActor(tx, workspaceId, principalId); // must be a workspace member
    await insertTeamMember(tx, ctx, workspaceId, teamId, principalId);
  });
}

/**
 * Join a team yourself: only public teams that are open to everyone, and never as a guest.
 * Invite-only teams need someone who manages the team's members (they pass team.members).
 */
export async function joinTeam(ctx: CommandContext, workspaceId: string, teamId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [team] = await tx
      .select({
        private: schema.team.private,
        joinPolicy: schema.team.joinPolicy,
        parentId: schema.team.parentId,
        subAccess: schema.team.subAccess,
      })
      .from(schema.team)
      .where(
        and(
          eq(schema.team.id, teamId),
          eq(schema.team.workspaceId, workspaceId),
          // A deleted team (T10) is gone until restored: nobody joins it meanwhile.
          isNull(schema.team.deletedAt),
        ),
      );
    if (!team) throw new CommandError("not_found", "Team not found");
    // A restricted sub-team (T21) is open to its parent's members.
    const open =
      actor.role !== "guest" &&
      ((!team.private && team.joinPolicy === "open") || restrictedFor(team, actor.memberOfTeamIds));
    if (!open && !can(actor, "team.members", { teamId })) {
      // A private team stays hidden from those who can't see it.
      if (!actor.teamIds.has(teamId)) throw new CommandError("not_found", "Team not found");
      throw new CommandError("forbidden", "This team is invite-only");
    }
    await insertTeamMember(tx, ctx, workspaceId, teamId, ctx.principalId);
    // An admin opening a private team's issues to themselves is worth a separate trail (D17).
    if (team.private && !actor.memberOfTeamIds.has(teamId))
      await audit(tx, ctx, workspaceId, "team.admin_joined", { teamId });
  });
}

/** Add the team_member row (no-op when it exists) and move the person into the team's sync group. */
export async function insertTeamMember(
  tx: Tx,
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  principalId: string,
) {
  const [existing] = await tx
    .select({ id: schema.teamMember.id })
    .from(schema.teamMember)
    .where(
      and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, principalId)),
    );
  if (existing) return;
  await requireParentMembership(tx, workspaceId, teamId, principalId);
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
      // Restricted sub-teams (T21) open up to the parent's new member.
      ...(await restrictedSubTeamIds(tx, teamId)).map((sub) => groupChange(principalId, sub)),
      {
        model: MODELS.teamMember,
        modelId: tm.id,
        action: "I",
        syncGroups: [groups.team(teamId)],
        data: { id: tm.id, workspaceId, teamId, principalId, role: tm.role },
      },
    ],
    ctx.clientTxId ?? null,
  );
}

export async function removeTeamMember(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { principalId: string },
) {
  const { principalId } = parse(z.object({ principalId: z.uuid() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    if (principalId !== ctx.principalId) authorize(actor, "team.members", { teamId });
    await refuseLastOwner(tx, teamId, principalId, "Make someone else an owner before leaving");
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
    const actions: PendingAction[] = [
      { model: MODELS.teamMember, modelId: tm.id, action: "D", syncGroups: [groups.team(teamId)] },
      groupChange(principalId, teamId),
      ...(await restrictedSubTeamIds(tx, teamId)).map((sub) => groupChange(principalId, sub)),
    ];
    // Sub-team members are on the parent (T20), so leaving a team leaves the teams below it.
    const nodes = await teamNodes(tx, workspaceId);
    for (const sub of teamDescendants(nodes, teamId)) {
      const name = nodes.find((n) => n.id === sub)?.name ?? "a sub-team";
      await refuseLastOwner(tx, sub, principalId, `Make someone else an owner of ${name} first`);
      const [gone] = await tx
        .delete(schema.teamMember)
        .where(
          and(eq(schema.teamMember.teamId, sub), eq(schema.teamMember.principalId, principalId)),
        )
        .returning();
      if (!gone) continue;
      await audit(tx, ctx, workspaceId, "team.member_removed", { teamId: sub, principalId });
      actions.push(
        { model: MODELS.teamMember, modelId: gone.id, action: "D", syncGroups: [groups.team(sub)] },
        groupChange(principalId, sub),
      );
    }
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
  });
}

/** A key is taken while any other team of the workspace uses it now or used it before. */
export async function refuseTakenKey(
  tx: Tx,
  workspaceId: string,
  key: string,
  exceptTeamId: string | null,
) {
  const rows = await tx
    .select({ id: schema.team.id })
    .from(schema.team)
    .where(
      and(
        eq(schema.team.workspaceId, workspaceId),
        sql`(${schema.team.key} = ${key} or ${key} = any(${schema.team.previousKeys}))`,
      ),
    );
  if (rows.some((r) => r.id !== exceptTeamId))
    throw new CommandError("conflict", "Another team uses or used this key", "key");
}

/** A team always keeps an owner: refuse to remove or demote its last one. */
async function refuseLastOwner(tx: Tx, teamId: string, principalId: string, message: string) {
  const owners = await tx
    .select({ principalId: schema.teamMember.principalId })
    .from(schema.teamMember)
    .where(and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.role, "owner")))
    .for("update");
  if (owners.length === 1 && owners[0]?.principalId === principalId)
    throw new CommandError("conflict", message);
}

/** Make a team member an owner, or a plain member again (team owners and workspace admins). */
export async function setTeamMemberRole(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { principalId: string; role: TeamMemberRole },
) {
  const { principalId, role } = parse(
    z.object({ principalId: z.uuid(), role: z.enum(TEAM_MEMBER_ROLES) }),
    input,
  );
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId });
    if (role === "member")
      await refuseLastOwner(tx, teamId, principalId, "A team needs at least one owner");
    const [target] = await tx
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(
        and(eq(schema.member.workspaceId, workspaceId), eq(schema.member.principalId, principalId)),
      );
    if (!target) throw new CommandError("not_found", "Not a member of this workspace");
    if (target.role === "guest" && role === "owner")
      throw new CommandError("validation", "Guests can't own a team", "role");
    const [tm] = await tx
      .update(schema.teamMember)
      .set({ role })
      .where(
        and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, principalId)),
      )
      .returning();
    if (!tm) throw new CommandError("not_found", "Not a member of this team");
    await audit(tx, ctx, workspaceId, "team.member_role_changed", { teamId, principalId, role });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.teamMember,
          modelId: tm.id,
          action: "U",
          syncGroups: [groups.team(teamId)],
          data: { role },
        },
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
