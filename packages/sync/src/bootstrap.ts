import {
  type Actor,
  loadActor,
  syncGroupsFor,
  toSyncedComment,
  toSyncedCommentReaction,
  toSyncedIssue,
  toSyncedIssueLabel,
  toSyncedLabel,
  toSyncedReaction,
  toSyncedRelation,
  toSyncedState,
  toSyncedTeam,
  toSyncedTeamMember,
  toSyncedUser,
} from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import {
  type BootstrapLine,
  EAGER_CLOSED_ISSUE_DAYS,
  SYNC_SCHEMA_VERSION,
  type SyncModel,
} from "@clyra/domain";
import { and, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

type Line = BootstrapLine;
const line = (m: SyncModel, d: object): Line => ({ m, d: d as Record<string, unknown> });

/**
 * Everything a client needs to render instantly, read from ONE repeatable-read snapshot so the
 * returned cursor (`lastSyncId`) matches the data exactly (design §5.4). `teams` limits the
 * snapshot to some teams: a partial bootstrap after gaining access to them.
 */
export async function bootstrap(
  db: Database,
  workspaceId: string,
  principalId: string,
  opts: { teams?: string[] } = {},
): Promise<Line[]> {
  return db.transaction(
    async (tx) => {
      const actor = await loadActor(tx, workspaceId, principalId);
      const [ws] = await tx
        .select({ lastSyncId: schema.workspace.lastSyncId })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, workspaceId));
      const partial = opts.teams !== undefined;
      const teamIds = [...actor.teamIds].filter((t) => !partial || opts.teams?.includes(t));
      const out: Line[] = [];

      if (!partial) {
        const members = await tx
          .select({
            member: schema.member,
            user: {
              name: schema.user.name,
              image: schema.user.image,
              timeZone: schema.user.timeZone,
            },
          })
          .from(schema.member)
          .leftJoin(schema.user, eq(schema.user.id, schema.member.principalId))
          .where(eq(schema.member.workspaceId, workspaceId));
        for (const r of members)
          out.push(line("user", toSyncedUser(r.member, r.user ?? undefined)));
        const wsLabels = await tx
          .select()
          .from(schema.label)
          .where(and(eq(schema.label.workspaceId, workspaceId), isNull(schema.label.teamId)));
        for (const l of wsLabels) out.push(line("label", toSyncedLabel(l)));
      }

      if (teamIds.length) {
        const teams = await tx.select().from(schema.team).where(inArray(schema.team.id, teamIds));
        for (const t of teams) out.push(line("team", toSyncedTeam(t)));
        const tms = await tx
          .select()
          .from(schema.teamMember)
          .where(inArray(schema.teamMember.teamId, teamIds));
        for (const m of tms) out.push(line("team_member", toSyncedTeamMember(m)));
        const states = await tx
          .select()
          .from(schema.workflowState)
          .where(inArray(schema.workflowState.teamId, teamIds));
        for (const s of states) out.push(line("workflow_state", toSyncedState(s)));
        const labels = await tx
          .select()
          .from(schema.label)
          .where(inArray(schema.label.teamId, teamIds));
        for (const l of labels) out.push(line("label", toSyncedLabel(l)));

        // Eager issues: open ones plus those closed recently. Older closed issues load lazily.
        const cutoff = new Date(Date.now() - EAGER_CLOSED_ISSUE_DAYS * 86_400_000);
        const issues = await tx
          .select()
          .from(schema.issue)
          .where(
            and(
              inArray(schema.issue.teamId, teamIds),
              isNull(schema.issue.deletedAt),
              isNull(schema.issue.archivedAt),
              or(
                and(isNull(schema.issue.completedAt), isNull(schema.issue.canceledAt)),
                gt(schema.issue.completedAt, cutoff),
                gt(schema.issue.canceledAt, cutoff),
              ),
            ),
          );
        for (const i of issues) out.push(line("issue", toSyncedIssue(i)));
        const issueIds = issues.map((i) => i.id);
        if (issueIds.length) {
          const links = await tx
            .select()
            .from(schema.issueLabel)
            .where(inArray(schema.issueLabel.issueId, issueIds));
          for (const l of links) out.push(line("issue_label", toSyncedIssueLabel(l)));
          const reactions = await tx
            .select()
            .from(schema.issueReaction)
            .where(inArray(schema.issueReaction.issueId, issueIds));
          for (const r of reactions) out.push(line("issue_reaction", toSyncedReaction(r)));
          const comments = await tx
            .select()
            .from(schema.comment)
            .where(inArray(schema.comment.issueId, issueIds))
            .orderBy(schema.comment.createdAt);
          for (const c of comments) out.push(line("comment", toSyncedComment(c)));
          const commentReactions = await tx
            .select()
            .from(schema.commentReaction)
            .where(inArray(schema.commentReaction.issueId, issueIds));
          for (const r of commentReactions)
            out.push(line("comment_reaction", toSyncedCommentReaction(r)));
          const rels = await tx
            .select()
            .from(schema.issueRelation)
            .where(
              or(
                inArray(schema.issueRelation.issueId, issueIds),
                inArray(schema.issueRelation.relatedIssueId, issueIds),
              ),
            );
          for (const r of rels) out.push(line("issue_relation", toSyncedRelation(r)));
        }
      }

      out.push({
        meta: {
          lastSyncId: ws?.lastSyncId ?? 0,
          groups: syncGroupsFor(actor),
          schemaVersion: SYNC_SCHEMA_VERSION,
          principalId,
          ...(partial && { teams: teamIds }),
        },
      });
      return out;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Lazy models (design §5.4): history of one issue, or closed issues past the eager window. */
export async function batch(
  db: Database,
  actor: Actor,
  q: { model: "issue_history"; issueId: string } | { model: "closed_issues"; teamId: string },
): Promise<Line[]> {
  if (q.model === "issue_history") {
    const [issue] = await db
      .select({ teamId: schema.issue.teamId })
      .from(schema.issue)
      .where(and(eq(schema.issue.id, q.issueId), eq(schema.issue.workspaceId, actor.workspaceId)));
    if (!issue || !actor.teamIds.has(issue.teamId)) return [];
    const rows = await db
      .select()
      .from(schema.issueHistory)
      .where(eq(schema.issueHistory.issueId, q.issueId))
      .orderBy(schema.issueHistory.createdAt);
    return rows.map((h) =>
      line("issue_history", {
        id: h.id,
        workspaceId: h.workspaceId,
        issueId: h.issueId,
        actorId: h.actorId,
        kind: h.kind,
        changes: h.changes,
        createdAt: h.createdAt.toISOString(),
      }),
    );
  }
  if (!actor.teamIds.has(q.teamId)) return [];
  const cutoff = new Date(Date.now() - EAGER_CLOSED_ISSUE_DAYS * 86_400_000);
  const rows = await db
    .select()
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.teamId, q.teamId),
        isNull(schema.issue.deletedAt),
        or(
          and(isNotNull(schema.issue.completedAt), lte(schema.issue.completedAt, cutoff)),
          and(isNotNull(schema.issue.canceledAt), lte(schema.issue.canceledAt, cutoff)),
        ),
      ),
    )
    .limit(5000);
  return rows.map((i) => line("issue", toSyncedIssue(i)));
}

/** Oldest action still in the log; a cursor older than this can't catch up and must re-bootstrap. */
export async function oldestRetainedSyncId(db: Database, workspaceId: string): Promise<number> {
  const [r] = await db
    .select({ min: sql<string | null>`min(${schema.syncAction.syncId})` })
    .from(schema.syncAction)
    .where(eq(schema.syncAction.workspaceId, workspaceId));
  return r?.min ? Number(r.min) : 0;
}
