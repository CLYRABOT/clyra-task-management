/**
 * Deleting and restoring a team (Batch 3 T10, D19). Delete is soft: the team, its issues, cycles
 * and labels drop out of every surface because access ignores deleted teams; restore within the
 * window brings everything back; the daily prune purges what's past it.
 */
import { type Database, schema } from "@clyra/db";
import type { SyncedTeam } from "@clyra/domain";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedTeam } from "../shared/models.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { groupChange } from "../states/index.ts";
import { refuseWithSubTeams } from "../team-hierarchy/index.ts";

/** How long a deleted team can be restored before the prune job removes it for good. */
export const TEAM_RESTORE_DAYS = 30;

/** Everyone in the workspace re-derives access: the team leaves (or returns to) their replicas. */
async function everyoneRegroups(tx: Tx, workspaceId: string, teamId: string) {
  const people = await tx
    .select({ id: schema.member.principalId })
    .from(schema.member)
    .where(eq(schema.member.workspaceId, workspaceId));
  return people.map((p) => groupChange(p.id, teamId));
}

export async function deleteTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { confirmKey: string },
): Promise<void> {
  const { confirmKey } = parse(z.object({ confirmKey: z.string().trim() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    // A retired team can still be deleted.
    authorize(actor, "team.manage", { teamId }, { allowRetired: true });
    // Serializes with other deletes in the workspace, so two can't each leave "one other" team.
    await tx.execute(sql`select 1 from workspace where id = ${workspaceId} for update`);
    const [team] = await tx
      .select()
      .from(schema.team)
      .where(and(eq(schema.team.id, teamId), isNull(schema.team.deletedAt)))
      .for("update");
    if (!team) throw new CommandError("not_found", "Team not found");
    if (confirmKey.toUpperCase() !== team.key)
      throw new CommandError("validation", `Type ${team.key} to confirm`, "confirmKey");
    await refuseWithSubTeams(tx, teamId, "delete");
    const others = await tx.$count(
      schema.team,
      and(
        eq(schema.team.workspaceId, workspaceId),
        isNull(schema.team.deletedAt),
        sql`${schema.team.id} <> ${teamId}`,
      ),
    );
    if (others === 0) throw new CommandError("conflict", "A workspace needs at least one team");
    const now = new Date();
    await tx
      .update(schema.team)
      .set({ deletedAt: now, deletedBy: ctx.principalId, updatedAt: now })
      .where(eq(schema.team.id, teamId));
    await audit(tx, ctx, workspaceId, "team.deleted", { teamId, key: team.key, name: team.name });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      await everyoneRegroups(tx, workspaceId, teamId),
      ctx.clientTxId ?? null,
    );
  });
}

/** Bring a deleted team back, within the restore window. Admins, or the team's owners. */
export async function restoreTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
): Promise<SyncedTeam> {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [team] = await tx
      .select()
      .from(schema.team)
      .where(
        and(
          eq(schema.team.id, teamId),
          eq(schema.team.workspaceId, workspaceId),
          isNotNull(schema.team.deletedAt),
        ),
      )
      .for("update");
    if (!team) throw new CommandError("not_found", "Team not found");
    // Access ignores deleted teams, so the usual team.manage check can't see this one.
    const admin = actor.role === "owner" || actor.role === "admin";
    if (!admin && !actor.ownerOfTeamIds.has(teamId))
      throw new CommandError("forbidden", "Only admins and the team's owners can restore it");
    const cutoff = Date.now() - TEAM_RESTORE_DAYS * 86_400_000;
    if (team.deletedAt && team.deletedAt.getTime() < cutoff)
      throw new CommandError("conflict", "This team was deleted too long ago to restore");
    const [restored] = await tx
      .update(schema.team)
      .set({ deletedAt: null, deletedBy: null, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!restored) throw new CommandError("not_found", "Team not found");
    await audit(tx, ctx, workspaceId, "team.restored", { teamId, key: team.key });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      await everyoneRegroups(tx, workspaceId, teamId),
      ctx.clientTxId ?? null,
    );
    return toSyncedTeam(restored);
  });
}

/**
 * Purge teams deleted longer ago than the restore window. The cascade removes their issues,
 * cycles and labels; personal rows that pointed at them (notifications, favorites) get delete
 * actions so open clients drop them too. One team per transaction; a rerun finds what's left.
 */
export async function purgeDeletedTeams(
  db: Database,
  opts: { days?: number; workspaceId?: string } = {},
): Promise<number> {
  const cutoff = new Date(Date.now() - (opts.days ?? TEAM_RESTORE_DAYS) * 86_400_000);
  const doomed = await db
    .select({ id: schema.team.id, workspaceId: schema.team.workspaceId })
    .from(schema.team)
    .where(
      and(
        isNotNull(schema.team.deletedAt),
        lt(schema.team.deletedAt, cutoff),
        opts.workspaceId ? eq(schema.team.workspaceId, opts.workspaceId) : undefined,
      ),
    );
  let purged = 0;
  for (const t of doomed) {
    await db.transaction(async (tx) => {
      const issues = tx
        .select({ id: schema.issue.id })
        .from(schema.issue)
        .where(eq(schema.issue.teamId, t.id));
      const notes = await tx
        .select({ id: schema.notification.id, userId: schema.notification.userId })
        .from(schema.notification)
        .where(inArray(schema.notification.issueId, issues));
      const favs = await tx
        .select({ id: schema.favorite.id, userId: schema.favorite.userId })
        .from(schema.favorite)
        .where(or(eq(schema.favorite.teamId, t.id), inArray(schema.favorite.issueId, issues)));
      const gone = await tx
        .delete(schema.team)
        .where(and(eq(schema.team.id, t.id), isNotNull(schema.team.deletedAt)))
        .returning({ id: schema.team.id });
      if (gone.length === 0) return;
      const actions: PendingAction[] = [
        ...notes.map((n) => ({
          model: MODELS.notification,
          modelId: n.id,
          action: "D" as const,
          syncGroups: [groups.user(n.userId)],
        })),
        ...favs.map((f) => ({
          model: MODELS.favorite,
          modelId: f.id,
          action: "D" as const,
          syncGroups: [groups.user(f.userId)],
        })),
      ];
      await appendSyncActions(tx, t.workspaceId, null, actions);
      purged++;
    });
  }
  return purged;
}
