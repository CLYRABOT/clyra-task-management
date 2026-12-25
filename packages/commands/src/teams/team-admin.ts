/** Administration → Teams (T6): the admin's view of every team, private ones included. */
import { schema } from "@clyra/db";
import type { AdminTeamRow } from "@clyra/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { requireRole } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { toSyncedTeam } from "../shared/models.ts";

/**
 * Every team with member and issue counts and its owners, deleted ones included (Recently deleted). Admins see private teams here but not
 * their issues (D17): reading those means adding themselves, which is audited.
 */
export async function listWorkspaceTeams(
  ctx: CommandContext,
  workspaceId: string,
): Promise<AdminTeamRow[]> {
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin"]);
  const teams = await ctx.db
    .select()
    .from(schema.team)
    .where(eq(schema.team.workspaceId, workspaceId));
  const members = await ctx.db
    .select({
      teamId: schema.teamMember.teamId,
      principalId: schema.teamMember.principalId,
      role: schema.teamMember.role,
    })
    .from(schema.teamMember)
    .where(eq(schema.teamMember.workspaceId, workspaceId));
  const issues = await ctx.db
    .select({ teamId: schema.issue.teamId, n: sql<number>`count(*)::int` })
    .from(schema.issue)
    .where(and(eq(schema.issue.workspaceId, workspaceId), isNull(schema.issue.deletedAt)))
    .groupBy(schema.issue.teamId);
  const issueCount = new Map(issues.map((r) => [r.teamId, r.n]));
  return teams.map((t) => {
    const mine = members.filter((m) => m.teamId === t.id);
    return {
      ...toSyncedTeam(t),
      memberCount: mine.length,
      issueCount: issueCount.get(t.id) ?? 0,
      ownerIds: mine.filter((m) => m.role === "owner").map((m) => m.principalId),
      joined: mine.some((m) => m.principalId === ctx.principalId),
      deletedAt: t.deletedAt?.toISOString() ?? null,
    };
  });
}
