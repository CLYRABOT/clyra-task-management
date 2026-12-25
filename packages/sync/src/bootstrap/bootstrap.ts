import {
  type Actor,
  loadActor,
  NOTIFICATION_RETENTION,
  syncGroupsFor,
  toSyncedComment,
  toSyncedCommentReaction,
  toSyncedCycle,
  toSyncedDocument,
  toSyncedDocumentMember,
  toSyncedDocumentPin,
  toSyncedDocumentView,
  toSyncedFavorite,
  toSyncedFavoriteFolder,
  toSyncedInitiative,
  toSyncedInitiativeParent,
  toSyncedInitiativeProject,
  toSyncedInitiativeUpdate,
  toSyncedInitiativeUpdateReaction,
  toSyncedIssue,
  toSyncedIssueLabel,
  toSyncedLabel,
  toSyncedMilestone,
  toSyncedNotification,
  toSyncedProject,
  toSyncedProjectDependency,
  toSyncedProjectLabel,
  toSyncedProjectUpdate,
  toSyncedProjectUpdateReaction,
  toSyncedReaction,
  toSyncedRelation,
  toSyncedReminder,
  toSyncedState,
  toSyncedSubscription,
  toSyncedTeam,
  toSyncedTeamMember,
  toSyncedTeamNotificationSetting,
  toSyncedTeamResource,
  toSyncedUser,
  toSyncedView,
  toSyncedViewSubscription,
  visibleDocumentRootIds,
  type Who,
} from "@clyra/commands";
import { commentColumns, type Database, issueColumns, schema } from "@clyra/db";
import {
  type BootstrapLine,
  EAGER_CLOSED_ISSUE_DAYS,
  SYNC_SCHEMA_VERSION,
  type SyncModel,
} from "@clyra/domain";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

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
  who: Who,
  opts: { teams?: string[] } = {},
): Promise<Line[]> {
  const principalId = typeof who === "string" ? who : who.principalId;
  return db.transaction(
    async (tx) => {
      const actor = await loadActor(tx, workspaceId, who);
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
              username: schema.user.username,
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
        const projectLabels = await tx
          .select()
          .from(schema.projectLabel)
          .where(eq(schema.projectLabel.workspaceId, workspaceId));
        for (const l of projectLabels) out.push(line("project_label", toSyncedProjectLabel(l)));
        // Personal rows: only the principal's own (they sync to the user: group).
        const folders = await tx
          .select()
          .from(schema.favoriteFolder)
          .where(
            and(
              eq(schema.favoriteFolder.workspaceId, workspaceId),
              eq(schema.favoriteFolder.userId, principalId),
            ),
          );
        for (const f of folders) out.push(line("favorite_folder", toSyncedFavoriteFolder(f)));
        const favorites = await tx
          .select()
          .from(schema.favorite)
          .where(
            and(
              eq(schema.favorite.workspaceId, workspaceId),
              eq(schema.favorite.userId, principalId),
            ),
          );
        for (const f of favorites) out.push(line("favorite", toSyncedFavorite(f)));
        const subscriptions = await tx
          .select()
          .from(schema.subscription)
          .where(
            and(
              eq(schema.subscription.workspaceId, workspaceId),
              eq(schema.subscription.userId, principalId),
            ),
          );
        for (const s of subscriptions) out.push(line("subscription", toSyncedSubscription(s)));
        const teamSettings = await tx
          .select()
          .from(schema.teamNotificationSetting)
          .where(
            and(
              eq(schema.teamNotificationSetting.workspaceId, workspaceId),
              eq(schema.teamNotificationSetting.userId, principalId),
            ),
          );
        for (const s of teamSettings)
          out.push(line("team_notification_setting", toSyncedTeamNotificationSetting(s)));
        const notifications = await tx
          .select()
          .from(schema.notification)
          .where(
            and(
              eq(schema.notification.workspaceId, workspaceId),
              eq(schema.notification.userId, principalId),
            ),
          )
          .orderBy(desc(schema.notification.createdAt))
          .limit(NOTIFICATION_RETENTION.maxPerUser);
        for (const n of notifications) out.push(line("notification", toSyncedNotification(n)));
        // Initiatives are for members; guests don't see them.
        if (actor.role !== "guest") {
          const initiatives = await tx
            .select()
            .from(schema.initiative)
            .where(
              and(
                eq(schema.initiative.workspaceId, workspaceId),
                isNull(schema.initiative.deletedAt),
              ),
            );
          const labelLinks = await tx
            .select()
            .from(schema.initiativeLabelLink)
            .where(eq(schema.initiativeLabelLink.workspaceId, workspaceId));
          const labelsOf = new Map<string, string[]>();
          for (const l of labelLinks)
            labelsOf.set(l.initiativeId, [...(labelsOf.get(l.initiativeId) ?? []), l.labelId]);
          for (const i of initiatives)
            out.push(line("initiative", toSyncedInitiative(i, labelsOf.get(i.id) ?? [])));
          // Updates of soft-deleted initiatives stay in the database but not in replicas.
          const liveIds = initiatives.map((i) => i.id);
          if (liveIds.length) {
            const updates = await tx
              .select()
              .from(schema.initiativeUpdate)
              .where(inArray(schema.initiativeUpdate.initiativeId, liveIds));
            for (const u of updates)
              out.push(line("initiative_update", toSyncedInitiativeUpdate(u)));
            const reactions = await tx
              .select()
              .from(schema.initiativeUpdateReaction)
              .where(inArray(schema.initiativeUpdateReaction.initiativeId, liveIds));
            for (const r of reactions)
              out.push(line("initiative_update_reaction", toSyncedInitiativeUpdateReaction(r)));
          }
          const parents = await tx
            .select()
            .from(schema.initiativeParent)
            .where(eq(schema.initiativeParent.workspaceId, workspaceId));
          for (const p of parents) out.push(line("initiative_parent", toSyncedInitiativeParent(p)));
          const links = await tx
            .select()
            .from(schema.initiativeProject)
            .where(eq(schema.initiativeProject.workspaceId, workspaceId));
          for (const l of links) out.push(line("initiative_project", toSyncedInitiativeProject(l)));
        }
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
        const cycles = await tx
          .select()
          .from(schema.cycle)
          .where(inArray(schema.cycle.teamId, teamIds));
        for (const c of cycles) out.push(line("cycle", toSyncedCycle(c)));
        const resources = await tx
          .select()
          .from(schema.teamResource)
          .where(inArray(schema.teamResource.teamId, teamIds));
        for (const r of resources) out.push(line("team_resource", toSyncedTeamResource(r)));
        const teamViews = await tx
          .select()
          .from(schema.view)
          .where(
            and(
              eq(schema.view.scope, "team"),
              inArray(schema.view.teamId, teamIds),
              isNull(schema.view.deletedAt),
            ),
          );
        for (const v of teamViews) out.push(line("view", toSyncedView(v)));

        // Projects shared with any visible team, with all their links (a team id the viewer
        // can't see is only an id), milestones and dependencies.
        const visible = await tx
          .selectDistinct({ id: schema.projectTeam.projectId })
          .from(schema.projectTeam)
          .innerJoin(schema.project, eq(schema.project.id, schema.projectTeam.projectId))
          .where(
            and(inArray(schema.projectTeam.teamId, teamIds), isNull(schema.project.deletedAt)),
          );
        const projectIds = visible.map((p) => p.id);
        if (projectIds.length) {
          // Sequential: the snapshot transaction is one connection.
          const projects = await tx
            .select()
            .from(schema.project)
            .where(inArray(schema.project.id, projectIds));
          const pTeams = await tx
            .select()
            .from(schema.projectTeam)
            .where(inArray(schema.projectTeam.projectId, projectIds));
          const pMembers = await tx
            .select()
            .from(schema.projectMember)
            .where(inArray(schema.projectMember.projectId, projectIds));
          const pLabels = await tx
            .select()
            .from(schema.projectLabelLink)
            .where(inArray(schema.projectLabelLink.projectId, projectIds));
          const milestones = await tx
            .select()
            .from(schema.projectMilestone)
            .where(inArray(schema.projectMilestone.projectId, projectIds));
          const deps = await tx
            .select()
            .from(schema.projectDependency)
            .where(
              or(
                inArray(schema.projectDependency.projectId, projectIds),
                inArray(schema.projectDependency.blockedById, projectIds),
              ),
            );
          const updates = await tx
            .select()
            .from(schema.projectUpdate)
            .where(inArray(schema.projectUpdate.projectId, projectIds));
          const updateReactions = await tx
            .select()
            .from(schema.projectUpdateReaction)
            .where(inArray(schema.projectUpdateReaction.projectId, projectIds));
          const group = <T extends { projectId: string }>(rows: T[], pick: (r: T) => string) => {
            const m = new Map<string, string[]>();
            for (const r of rows) m.set(r.projectId, [...(m.get(r.projectId) ?? []), pick(r)]);
            return (id: string) => (m.get(id) ?? []).sort();
          };
          const teamsOf = group(pTeams, (r) => r.teamId);
          const membersOf = group(pMembers, (r) => r.userId);
          const labelsOf = group(pLabels, (r) => r.labelId);
          for (const p of projects)
            out.push(
              line(
                "project",
                toSyncedProject(p, {
                  teamIds: teamsOf(p.id),
                  memberIds: membersOf(p.id),
                  labelIds: labelsOf(p.id),
                }),
              ),
            );
          for (const m of milestones) out.push(line("project_milestone", toSyncedMilestone(m)));
          for (const d of deps) out.push(line("project_dependency", toSyncedProjectDependency(d)));
          for (const u of updates) out.push(line("project_update", toSyncedProjectUpdate(u)));
          for (const r of updateReactions)
            out.push(line("project_update_reaction", toSyncedProjectUpdateReaction(r)));
        }

        // Eager issues: open ones plus those closed recently, and any your notifications are about
        // (so the inbox can show them). Older closed issues load lazily.
        const cutoff = new Date(Date.now() - EAGER_CLOSED_ISSUE_DAYS * 86_400_000);
        const issues = await tx
          .select(issueColumns)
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
                inArray(
                  schema.issue.id,
                  tx
                    .select({ id: schema.notification.issueId })
                    .from(schema.notification)
                    .where(
                      and(
                        eq(schema.notification.workspaceId, workspaceId),
                        eq(schema.notification.userId, principalId),
                      ),
                    ),
                ),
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
            .select(commentColumns)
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

      // Documents resolve access through their root (D24), so they're sent in both modes: a partial
      // bootstrap upserts, and gaining a team may open its documents.
      const roots = [...(await visibleDocumentRootIds(tx, actor))];
      if (roots.length) {
        const pages = await tx
          .select()
          .from(schema.document)
          .where(and(inArray(schema.document.rootId, roots), isNull(schema.document.deletedAt)));
        for (const d of pages) out.push(line("document", toSyncedDocument(d)));
        const members = await tx
          .select()
          .from(schema.documentMember)
          .where(inArray(schema.documentMember.documentId, roots));
        for (const m of members) out.push(line("document_member", toSyncedDocumentMember(m)));
        // Their comment threads (DOC17), in batches so a big workspace stays one bounded query each.
        const pageIds = pages.map((d) => d.id);
        for (let i = 0; i < pageIds.length; i += 1000) {
          const ids = pageIds.slice(i, i + 1000);
          const comments = await tx
            .select(commentColumns)
            .from(schema.comment)
            .where(inArray(schema.comment.documentId, ids))
            .orderBy(schema.comment.createdAt);
          for (const c of comments) out.push(line("comment", toSyncedComment(c)));
          const reactions = await tx
            .select()
            .from(schema.commentReaction)
            .where(inArray(schema.commentReaction.documentId, ids));
          for (const r of reactions) out.push(line("comment_reaction", toSyncedCommentReaction(r)));
        }
      }
      if (!partial) {
        const mine = (t: typeof schema.documentView | typeof schema.documentPin) =>
          and(eq(t.workspaceId, workspaceId), eq(t.userId, principalId));
        const views = await tx.select().from(schema.documentView).where(mine(schema.documentView));
        for (const v of views) out.push(line("document_view", toSyncedDocumentView(v)));
        const pins = await tx.select().from(schema.documentPin).where(mine(schema.documentPin));
        for (const p of pins) out.push(line("document_pin", toSyncedDocumentPin(p)));
        const reminders = await tx
          .select()
          .from(schema.reminder)
          .where(
            and(
              eq(schema.reminder.workspaceId, workspaceId),
              eq(schema.reminder.userId, principalId),
            ),
          );
        for (const r of reminders) out.push(line("reminder", toSyncedReminder(r)));
        // Saved views: your personal ones, and the workspace's unless you're a guest. Team views
        // come with their team above.
        const savedViews = await tx
          .select()
          .from(schema.view)
          .where(
            and(
              eq(schema.view.workspaceId, workspaceId),
              isNull(schema.view.deletedAt),
              or(
                and(eq(schema.view.scope, "personal"), eq(schema.view.ownerId, principalId)),
                actor.role === "guest" ? sql`false` : eq(schema.view.scope, "workspace"),
              ),
            ),
          );
        for (const v of savedViews) out.push(line("view", toSyncedView(v)));
        const viewSubs = await tx
          .select()
          .from(schema.viewSubscription)
          .where(
            and(
              eq(schema.viewSubscription.workspaceId, workspaceId),
              eq(schema.viewSubscription.userId, principalId),
            ),
          );
        for (const s of viewSubs) out.push(line("view_subscription", toSyncedViewSubscription(s)));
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
  q:
    | { model: "issue_history"; issueId: string }
    | { model: "project_history"; projectId: string }
    | { model: "closed_issues"; teamId: string },
): Promise<Line[]> {
  if (q.model === "project_history") {
    const [project] = await db
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(
        and(
          eq(schema.project.id, q.projectId),
          eq(schema.project.workspaceId, actor.workspaceId),
          isNull(schema.project.deletedAt),
        ),
      );
    if (!project) return [];
    const teams = await db
      .select({ teamId: schema.projectTeam.teamId })
      .from(schema.projectTeam)
      .where(eq(schema.projectTeam.projectId, q.projectId));
    if (!teams.some((t) => actor.teamIds.has(t.teamId))) return [];
    const rows = await db
      .select()
      .from(schema.projectHistory)
      .where(eq(schema.projectHistory.projectId, q.projectId))
      // The newest 1000, oldest first.
      .orderBy(desc(schema.projectHistory.createdAt), desc(schema.projectHistory.id))
      .limit(1000);
    return rows.reverse().map((h) =>
      line("project_history", {
        id: h.id,
        workspaceId: h.workspaceId,
        projectId: h.projectId,
        actorId: h.actorId,
        kind: h.kind,
        changes: h.changes,
        createdAt: h.createdAt.toISOString(),
      }),
    );
  }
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
    .select(issueColumns)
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
