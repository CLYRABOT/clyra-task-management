/**
 * Retiring a team (Batch 3 T11): the team stays readable by link and search, but nothing in it
 * changes until it's restored. Open issues are cancelled first, or moved away beforehand with
 * the T12 move.
 */
import { schema } from "@clyra/db";
import type { SyncedTeam } from "@clyra/domain";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit/index.ts";
import { updateIssue } from "../issues/index.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedTeam } from "../shared/models.ts";
import { authorize, loadActor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { refuseWithSubTeams } from "../team-hierarchy/index.ts";

const OPEN_TYPES = ["triage", "backlog", "unstarted", "started"] as const;

const retireSchema = z.object({ openIssues: z.enum(["cancel", "keep"]) });

/** The team's open (not completed or canceled) issues. */
async function openIssueIds(ctx: CommandContext, teamId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ id: schema.issue.id })
    .from(schema.issue)
    .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
    .where(
      and(
        eq(schema.issue.teamId, teamId),
        isNull(schema.issue.deletedAt),
        inArray(schema.workflowState.type, [...OPEN_TYPES]),
      ),
    );
  return rows.map((r) => r.id);
}

export async function retireTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: z.input<typeof retireSchema>,
): Promise<SyncedTeam> {
  const { openIssues } = parse(retireSchema, input);
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  authorize(actor, "team.manage", { teamId });
  await refuseWithSubTeams(ctx.db, teamId, "retire");
  if (openIssues === "cancel") {
    const [canceled] = await ctx.db
      .select({ id: schema.workflowState.id })
      .from(schema.workflowState)
      .where(
        and(eq(schema.workflowState.teamId, teamId), eq(schema.workflowState.type, "canceled")),
      )
      .orderBy(asc(schema.workflowState.position));
    if (!canceled)
      throw new CommandError("validation", "The team has no canceled status", "openIssues");
    // Each through updateIssue, so history, sync and close rules behave as for a manual cancel.
    for (const id of await openIssueIds(ctx, teamId))
      await updateIssue(ctx, workspaceId, id, { stateId: canceled.id });
  }
  return ctx.db.transaction(async (tx) => {
    const fresh = await loadActor(tx, workspaceId, ctx);
    authorize(fresh, "team.manage", { teamId });
    const [team] = await tx
      .update(schema.team)
      .set({ retiredAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.team.id, teamId), isNull(schema.team.retiredAt)))
      .returning();
    if (!team) throw new CommandError("conflict", "Team is retired");
    await audit(tx, ctx, workspaceId, "team.retired", { teamId, openIssues });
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
          data: { retiredAt: team.retiredAt?.toISOString() ?? null },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedTeam(team);
  });
}

/** Bring a retired team back to normal. Team owners and admins. */
export async function unretireTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
): Promise<SyncedTeam> {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId }, { allowRetired: true });
    const [team] = await tx
      .update(schema.team)
      .set({ retiredAt: null, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId,
      from: { retired: true },
      to: { retired: false },
    });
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
          data: { retiredAt: null },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedTeam(team);
  });
}
