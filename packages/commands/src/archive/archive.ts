/**
 * A team's archive (Batch 3 T16, with M2 "Trash and restore"): archived issues, which leave
 * everyone's replica and are read-only until unarchived, and issues and projects deleted in the
 * last 30 days, which can be restored. Older deletions are purged by the daily prune.
 */
import { type Database, issueColumns, schema } from "@clyra/db";
import type { SyncedIssue, SyncedProject } from "@clyra/domain";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedComment,
  toSyncedCommentReaction,
  toSyncedIssue,
  toSyncedIssueLabel,
  toSyncedMilestone,
  toSyncedProject,
  toSyncedProjectUpdate,
  toSyncedProjectUpdateReaction,
  toSyncedReaction,
} from "../shared/models.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";

/** How long deleted issues and projects can be restored. */
export const TRASH_DAYS = 30;
const cutoff = (days = TRASH_DAYS) => new Date(Date.now() - days * 86_400_000);

export type TeamArchive = {
  archivedIssues: SyncedIssue[];
  deletedIssues: SyncedIssue[];
  deletedProjects: SyncedProject[];
};

/** The archive page's data, newest first. Cycles come from the replica (completed ones). */
export async function getTeamArchive(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
): Promise<TeamArchive> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  authorize(actor, "issue.read", { teamId });
  const archived = await ctx.db
    .select(issueColumns)
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.teamId, teamId),
        isNotNull(schema.issue.archivedAt),
        isNull(schema.issue.deletedAt),
      ),
    )
    .orderBy(desc(schema.issue.archivedAt))
    .limit(200);
  const deleted = await ctx.db
    .select(issueColumns)
    .from(schema.issue)
    .where(and(eq(schema.issue.teamId, teamId), gte(schema.issue.deletedAt, cutoff())))
    .orderBy(desc(schema.issue.deletedAt))
    .limit(200);
  const projects = await ctx.db
    .select({ project: schema.project })
    .from(schema.project)
    .innerJoin(schema.projectTeam, eq(schema.projectTeam.projectId, schema.project.id))
    .where(and(eq(schema.projectTeam.teamId, teamId), gte(schema.project.deletedAt, cutoff())))
    .orderBy(desc(schema.project.deletedAt))
    .limit(100);
  return {
    archivedIssues: archived.map(toSyncedIssue),
    deletedIssues: deleted.map(toSyncedIssue),
    deletedProjects: projects.map(({ project }) =>
      toSyncedProject(project, { teamIds: [teamId], memberIds: [], labelIds: [] }),
    ),
  };
}

/** Lock an issue of the workspace for archive changes. */
async function lockForArchive(tx: Tx, workspaceId: string, issueId: string) {
  const [row] = await tx
    .select()
    .from(schema.issue)
    .where(and(eq(schema.issue.id, issueId), eq(schema.issue.workspaceId, workspaceId)))
    .for("update");
  if (!row) throw new CommandError("not_found", "Issue not found");
  return row;
}

/**
 * Everything a client needs to show an issue it didn't hold: the row and what hangs off it.
 * Relations are left out on purpose: deleting removed them, and archived issues keep theirs in
 * the other issue's replica.
 */
async function issueInsertActions(tx: Tx, issue: typeof schema.issue.$inferSelect) {
  const g = [groups.team(issue.teamId)];
  const id = issue.id;
  const actions: PendingAction[] = [
    { model: MODELS.issue, modelId: id, action: "I", syncGroups: g, data: toSyncedIssue(issue) },
  ];
  const labels = await tx.select().from(schema.issueLabel).where(eq(schema.issueLabel.issueId, id));
  for (const l of labels)
    actions.push({
      model: MODELS.issueLabel,
      modelId: l.id,
      action: "I",
      syncGroups: g,
      data: toSyncedIssueLabel(l),
    });
  const reactions = await tx
    .select()
    .from(schema.issueReaction)
    .where(eq(schema.issueReaction.issueId, id));
  for (const r of reactions)
    actions.push({
      model: MODELS.issueReaction,
      modelId: r.id,
      action: "I",
      syncGroups: g,
      data: toSyncedReaction(r),
    });
  const comments = await tx.select().from(schema.comment).where(eq(schema.comment.issueId, id));
  for (const c of comments)
    actions.push({
      model: MODELS.comment,
      modelId: c.id,
      action: "I",
      syncGroups: g,
      data: toSyncedComment(c),
    });
  const commentReactions = await tx
    .select()
    .from(schema.commentReaction)
    .where(eq(schema.commentReaction.issueId, id));
  for (const r of commentReactions)
    actions.push({
      model: MODELS.commentReaction,
      modelId: r.id,
      action: "I",
      syncGroups: g,
      data: toSyncedCommentReaction(r),
    });
  return actions;
}

/** Archive an issue: it leaves replicas and becomes read-only until unarchived. */
export async function archiveIssue(ctx: CommandContext, workspaceId: string, issueId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockForArchive(tx, workspaceId, issueId);
    if (prev.deletedAt) throw new CommandError("not_found", "Issue not found");
    authorize(actor, "issue.write", { teamId: prev.teamId });
    if (prev.archivedAt) return;
    const now = new Date();
    await tx
      .update(schema.issue)
      .set({ archivedAt: now, updatedAt: now })
      .where(eq(schema.issue.id, issueId));
    // Clients drop the issue (and, locally, what hangs off it), as for archived issues at bootstrap.
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.issue,
          modelId: issueId,
          action: "D",
          syncGroups: [groups.team(prev.teamId)],
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export async function unarchiveIssue(ctx: CommandContext, workspaceId: string, issueId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockForArchive(tx, workspaceId, issueId);
    if (prev.deletedAt || !prev.archivedAt) throw new CommandError("not_found", "Issue not found");
    authorize(actor, "issue.write", { teamId: prev.teamId });
    const [next] = await tx
      .update(schema.issue)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(schema.issue.id, issueId))
      .returning();
    if (!next) throw new CommandError("not_found", "Issue not found");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      await issueInsertActions(tx, next),
      ctx.clientTxId ?? null,
    );
    return toSyncedIssue(next);
  });
}

/** Bring back an issue deleted in the last 30 days. Its relations and sub-issue links are gone. */
export async function restoreIssue(ctx: CommandContext, workspaceId: string, issueId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockForArchive(tx, workspaceId, issueId);
    if (!prev.deletedAt) throw new CommandError("not_found", "Issue not found");
    authorize(actor, "issue.write", { teamId: prev.teamId });
    if (prev.deletedAt < cutoff())
      throw new CommandError("conflict", "This issue was deleted too long ago to restore");
    const [next] = await tx
      .update(schema.issue)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(schema.issue.id, issueId))
      .returning();
    if (!next) throw new CommandError("not_found", "Issue not found");
    // An archived issue comes back to the archive, not to replicas.
    if (!next.archivedAt)
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        await issueInsertActions(tx, next),
        ctx.clientTxId ?? null,
      );
    return toSyncedIssue(next);
  });
}

/** Bring back a project deleted in the last 30 days, with its milestones and updates. */
export async function restoreProject(ctx: CommandContext, workspaceId: string, projectId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [prev] = await tx
      .select()
      .from(schema.project)
      .where(and(eq(schema.project.id, projectId), eq(schema.project.workspaceId, workspaceId)))
      .for("update");
    if (!prev?.deletedAt) throw new CommandError("not_found", "Project not found");
    const teamIds = (
      await tx
        .select({ id: schema.projectTeam.teamId })
        .from(schema.projectTeam)
        .where(eq(schema.projectTeam.projectId, projectId))
    )
      .map((t) => t.id)
      .sort();
    authorize(actor, "project.write", { teamIds });
    if (prev.deletedAt < cutoff())
      throw new CommandError("conflict", "This project was deleted too long ago to restore");
    const [next] = await tx
      .update(schema.project)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(schema.project.id, projectId))
      .returning();
    if (!next) throw new CommandError("not_found", "Project not found");
    const memberIds = (
      await tx
        .select({ id: schema.projectMember.userId })
        .from(schema.projectMember)
        .where(eq(schema.projectMember.projectId, projectId))
    )
      .map((m) => m.id)
      .sort();
    const labelIds = (
      await tx
        .select({ id: schema.projectLabelLink.labelId })
        .from(schema.projectLabelLink)
        .where(eq(schema.projectLabelLink.projectId, projectId))
    )
      .map((l) => l.id)
      .sort();
    const g = teamIds.map(groups.team);
    const synced = toSyncedProject(next, { teamIds, memberIds, labelIds });
    const actions: PendingAction[] = [
      { model: MODELS.project, modelId: projectId, action: "I", syncGroups: g, data: synced },
    ];
    const milestones = await tx
      .select()
      .from(schema.projectMilestone)
      .where(eq(schema.projectMilestone.projectId, projectId));
    for (const m of milestones)
      actions.push({
        model: MODELS.projectMilestone,
        modelId: m.id,
        action: "I",
        syncGroups: g,
        data: toSyncedMilestone(m),
      });
    const updates = await tx
      .select()
      .from(schema.projectUpdate)
      .where(eq(schema.projectUpdate.projectId, projectId));
    for (const u of updates)
      actions.push({
        model: MODELS.projectUpdate,
        modelId: u.id,
        action: "I",
        syncGroups: g,
        data: toSyncedProjectUpdate(u),
      });
    const reactions = await tx
      .select()
      .from(schema.projectUpdateReaction)
      .where(eq(schema.projectUpdateReaction.projectId, projectId));
    for (const r of reactions)
      actions.push({
        model: MODELS.projectUpdateReaction,
        modelId: r.id,
        action: "I",
        syncGroups: g,
        data: toSyncedProjectUpdateReaction(r),
      });
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return synced;
  });
}

/**
 * Purge issues and projects deleted longer ago than the restore window. Personal rows that
 * pointed at them (notifications, favorites) get delete actions for open clients. Batched,
 * one transaction per batch; a rerun finds what's left.
 */
export async function purgeDeletedItems(
  db: Database,
  opts: { days?: number; workspaceId?: string; batch?: number } = {},
): Promise<{ issues: number; projects: number }> {
  const before = cutoff(opts.days);
  const batch = opts.batch ?? 200;
  const inWs = (col: typeof schema.issue.workspaceId | typeof schema.project.workspaceId) =>
    opts.workspaceId ? eq(col, opts.workspaceId) : undefined;
  const personalDeletes = async (
    tx: Tx,
    where: { issueIds?: string[]; projectIds?: string[] },
  ): Promise<Map<string, PendingAction[]>> => {
    const byWs = new Map<string, PendingAction[]>();
    const add = (ws: string, a: PendingAction) => byWs.set(ws, [...(byWs.get(ws) ?? []), a]);
    const issueIds = where.issueIds ?? [];
    const projectIds = where.projectIds ?? [];
    const noteConds = [
      issueIds.length ? inArray(schema.notification.issueId, issueIds) : undefined,
      projectIds.length ? inArray(schema.notification.projectId, projectIds) : undefined,
    ].filter(Boolean);
    if (noteConds.length) {
      const notes = await tx
        .select({
          id: schema.notification.id,
          userId: schema.notification.userId,
          ws: schema.notification.workspaceId,
        })
        .from(schema.notification)
        .where(or(...noteConds));
      for (const n of notes)
        add(n.ws, {
          model: MODELS.notification,
          modelId: n.id,
          action: "D",
          syncGroups: [groups.user(n.userId)],
        });
    }
    const favConds = [
      issueIds.length ? inArray(schema.favorite.issueId, issueIds) : undefined,
      projectIds.length ? inArray(schema.favorite.projectId, projectIds) : undefined,
    ].filter(Boolean);
    if (favConds.length) {
      const favs = await tx
        .select({
          id: schema.favorite.id,
          userId: schema.favorite.userId,
          ws: schema.favorite.workspaceId,
        })
        .from(schema.favorite)
        .where(or(...favConds));
      for (const f of favs)
        add(f.ws, {
          model: MODELS.favorite,
          modelId: f.id,
          action: "D",
          syncGroups: [groups.user(f.userId)],
        });
    }
    return byWs;
  };
  const flush = async (tx: Tx, byWs: Map<string, PendingAction[]>) => {
    // A fixed order, so two transactions never take workspace locks in opposite orders.
    for (const ws of [...byWs.keys()].sort())
      await appendSyncActions(tx, ws, null, byWs.get(ws) ?? []);
  };
  let issues = 0;
  for (;;) {
    const n = await db.transaction(async (tx) => {
      const doomed = await tx
        .select({ id: schema.issue.id })
        .from(schema.issue)
        .where(and(lt(schema.issue.deletedAt, before), inWs(schema.issue.workspaceId)))
        .limit(batch)
        .for("update", { skipLocked: true });
      if (doomed.length === 0) return 0;
      const ids = doomed.map((d) => d.id);
      const actions = await personalDeletes(tx, { issueIds: ids });
      await tx.delete(schema.issue).where(inArray(schema.issue.id, ids));
      await flush(tx, actions);
      return ids.length;
    });
    issues += n;
    if (n < batch) break;
  }
  let projects = 0;
  for (;;) {
    const n = await db.transaction(async (tx) => {
      const doomed = await tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(and(lt(schema.project.deletedAt, before), inWs(schema.project.workspaceId)))
        .limit(batch)
        .for("update", { skipLocked: true });
      if (doomed.length === 0) return 0;
      const ids = doomed.map((d) => d.id);
      const actions = await personalDeletes(tx, { projectIds: ids });
      // Issues still pointing at a purged project lose the link, and clients hear about it.
      const detached = await tx
        .update(schema.issue)
        .set({ projectId: null, milestoneId: null })
        .where(inArray(schema.issue.projectId, ids))
        .returning({
          id: schema.issue.id,
          teamId: schema.issue.teamId,
          ws: schema.issue.workspaceId,
          deletedAt: schema.issue.deletedAt,
        });
      for (const i of detached)
        if (!i.deletedAt)
          actions.set(i.ws, [
            ...(actions.get(i.ws) ?? []),
            {
              model: MODELS.issue,
              modelId: i.id,
              action: "U",
              syncGroups: [groups.team(i.teamId)],
              data: { projectId: null, milestoneId: null },
            },
          ]);
      await tx.delete(schema.project).where(inArray(schema.project.id, ids));
      await flush(tx, actions);
      return ids.length;
    });
    projects += n;
    if (n < batch) break;
  }
  return { issues, projects };
}
