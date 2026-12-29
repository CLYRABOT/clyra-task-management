/**
 * Writes. Each applies optimistically to the local collections and sends the matching command to
 * the server in one sync transaction; a rejection rolls the local change back and shows a toast.
 */
import {
  type CreateIssueInput,
  cyclesTeamId,
  type IssueRelationInput,
  MAX_DUPLICATED_SUB_ISSUES,
  type MutateOp,
  newId,
  type SyncedIssue,
  type SyncedTeam,
  statesTeamId,
  todayIn,
  type UpdateIssueInput,
} from "@clyra/domain";
import { type JSONContent, jsonToMarkdown } from "@clyra/richtext";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

/** Mirrors updateIssue's cycle rules: a move leaves the cycle, reopening leaves a finished one,
 * and reaching a new kind of status may auto-add. */
function cycleAfter(prev: SyncedIssue, patch: UpdateIssueInput): { cycleId?: string | null } {
  const s = issuesStore.state;
  const typeOf = (id: string | undefined) => s.states.find((st) => st.id === id)?.type;
  const teamId = patch.teamId ?? prev.teamId;
  const stateId = patch.stateId ?? prev.stateId;
  // The server picks the same kind of status in the new team, so the old state's type stands in.
  if (patch.teamId && patch.teamId !== prev.teamId)
    return { cycleId: autoCycleFor(patch.teamId, stateId) };
  const prevType = typeOf(prev.stateId);
  const type = typeOf(stateId);
  const closed = (t: string | undefined) => t === "completed" || t === "canceled";
  let cycleId = prev.cycleId;
  if (closed(prevType) && !closed(type) && cycleId) {
    const cycle = s.cycles.find((c) => c.id === cycleId);
    if (!cycle || cycle.completedAt) {
      const team = s.teams.find((t) => t.id === teamId);
      const today = todayIn(team?.timeZone ?? "UTC");
      cycleId =
        (team?.cyclesEnabled &&
          s.cycles
            .filter(
              (c) =>
                c.teamId === cyclesTeamId(s.teams, teamId) && !c.completedAt && c.endsOn > today,
            )
            .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0]?.id) ||
        null;
    }
  }
  if (!cycleId && type !== prevType) cycleId = autoCycleFor(teamId, stateId);
  return cycleId === prev.cycleId ? {} : { cycleId };
}

/** Mirrors updateIssue's T17 rule: into a cycle leaves Backlog, out of one may return to it. */
function stateAfterCycle(prev: SyncedIssue, cycleId: string | null): string | null {
  if (cycleId === prev.cycleId) return null;
  const s = issuesStore.state;
  const states = s.states
    .filter((st) => st.teamId === statesTeamId(s.teams, prev.teamId))
    .sort((a, b) => a.position - b.position);
  const type = states.find((st) => st.id === prev.stateId)?.type;
  if (cycleId && type === "backlog")
    return states.find((st) => st.type === "unstarted")?.id ?? null;
  const team = s.teams.find((t) => t.id === prev.teamId);
  if (!cycleId && prev.cycleId && type === "unstarted" && team?.cycleRemoveToBacklog)
    return states.find((st) => st.type === "backlog")?.id ?? null;
  return null;
}

/** Mirrors the server's autoCycle, so the issue lands in the cycle before the server answers. */
function autoCycleFor(issueTeamId: string, stateId: string): string | null {
  const s = issuesStore.state;
  const type = s.states.find((st) => st.id === stateId)?.type;
  const teamId = cyclesTeamId(s.teams, issueTeamId);
  const team = s.teams.find((t) => t.id === teamId);
  if (!team?.cyclesEnabled || (type !== "started" && type !== "completed")) return null;
  if (type === "started" ? !team.cycleAutoAddStarted : !team.cycleAutoAddCompleted) return null;
  const today = todayIn(team.timeZone);
  const next = s.cycles
    .filter((c) => c.teamId === teamId && !c.completedAt && c.endsOn > today)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
  if (!next) return null;
  return next.startsOn <= today || type === "started" ? next.id : null;
}

function lifecycle(stateId: string, prev: SyncedIssue | null, now: string) {
  const type = issuesStore.state.states.find((s) => s.id === stateId)?.type;
  return {
    startedAt:
      type === "started" || type === "completed"
        ? (prev?.startedAt ?? now)
        : (prev?.startedAt ?? null),
    completedAt: type === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: type === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

/**
 * Creates an issue. `relatedIssueIds` link it to other issues ("related") in the same server
 * transaction, so the issue and its links appear together or not at all.
 */
/**
 * The row an issue shows as until the server's arrives. `offset` spaces out provisional numbers
 * when several issues of one team are made at once.
 */
function optimisticIssue(workspaceId: string, input: CreateIssueInput, offset = 0): SyncedIssue {
  const s = issuesStore.state;
  const teamIssues = s.issues.filter((i) => i.teamId === input.teamId);
  const statesFrom = statesTeamId(s.teams, input.teamId);
  const stateId =
    input.stateId ??
    s.states
      .filter((st) => st.teamId === statesFrom && st.type === "unstarted")
      .sort((a, b) => a.position - b.position)[0]?.id ??
    s.states
      .filter((st) => st.teamId === statesFrom && st.type === "backlog")
      .sort((a, b) => a.position - b.position)[0]?.id;
  if (!stateId) throw new Error("The team has no workflow states");
  const now = new Date().toISOString();
  // Provisional number until the server assigns the real one (it arrives with the delta).
  return {
    id: input.id,
    workspaceId,
    teamId: input.teamId,
    number: teamIssues.reduce((max, i) => Math.max(max, i.number), 0) + 1 + offset,
    title: input.title.trim(),
    description: input.descriptionDoc
      ? jsonToMarkdown(input.descriptionDoc as JSONContent) || null
      : input.description,
    stateId,
    assigneeId: input.assigneeId,
    creatorId: s.viewerId[workspaceId] ?? null,
    priority: input.priority as SyncedIssue["priority"],
    estimate: input.estimate,
    parentId: input.parentId,
    dueDate: input.dueDate,
    projectId: input.projectId ?? null,
    milestoneId: input.milestoneId ?? null,
    cycleId: input.cycleId ?? autoCycleFor(input.teamId, stateId),
    sortOrder: teamIssues.reduce((min, i) => Math.min(min, i.sortOrder), 0) - 1,
    ...lifecycle(stateId, null, now),
    // SLA rules run on the server; their result arrives with the delta.
    slaStartedAt: null,
    slaBreachesAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function createIssue(
  workspaceId: string,
  input: CreateIssueInput,
  relatedIssueIds: string[] = [],
): Promise<SyncedIssue> {
  const issue = optimisticIssue(workspaceId, input);
  const engine = engineFor(workspaceId);
  const relations = [...new Set(relatedIssueIds)].map((relatedIssueId) => ({
    id: newId(),
    workspaceId,
    issueId: issue.id,
    relatedIssueId,
    type: "related" as const,
  }));
  const ops: MutateOp[] = [
    { op: "create", model: "issue", data: input },
    ...relations.map((data) => ({ op: "create" as const, model: "issue_relation" as const, data })),
  ];
  const done = engine.mutate(ops, () => {
    engine.collections.issue.insert(issue);
    for (const rel of relations) engine.collections.issue_relation.insert(rel);
    for (const labelId of new Set(input.labelIds))
      engine.collections.issue_label.insert({
        id: newId(),
        workspaceId,
        issueId: issue.id,
        labelId,
      });
  });
  // The UI moves on at once; errors surface as a toast and the row disappears again.
  done.catch(() => {});
  return issue;
}

/**
 * Copies an issue and, when asked, its sub-issues (the server's duplicateIssue has the rules).
 * The copies show at once; resolves with the copy as the server stored it (its real number).
 */
export async function duplicateIssue(
  workspaceId: string,
  sourceId: string,
  withSubIssues: boolean,
): Promise<SyncedIssue | undefined> {
  const s = issuesStore.state;
  const source = s.issues.find((i) => i.id === sourceId);
  if (!source) throw new Error("Issue not found");
  const children = withSubIssues
    ? s.issues
        .filter((i) => i.parentId === sourceId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .slice(0, MAX_DUPLICATED_SUB_ISSUES)
    : [];
  const copyOf = (src: SyncedIssue, id: string, parentId: string | null): CreateIssueInput => {
    const type = s.states.find((st) => st.id === src.stateId)?.type;
    const cycle = s.cycles.find((c) => c.id === src.cycleId);
    return {
      id,
      teamId: src.teamId,
      title: src.title,
      description: src.description,
      stateId: type === "completed" || type === "canceled" ? null : src.stateId,
      assigneeId: src.assigneeId,
      priority: src.priority,
      estimate: src.estimate,
      labelIds: s.issueLabels.filter((l) => l.issueId === src.id).map((l) => l.labelId),
      parentId,
      dueDate: src.dueDate,
      projectId: src.projectId,
      milestoneId: src.milestoneId,
      cycleId: cycle && !cycle.completedAt ? cycle.id : null,
    };
  };
  const id = newId();
  const subIssues = children.map((c) => ({ id: newId(), sourceId: c.id }));
  const inputs = [
    copyOf(source, id, source.parentId),
    ...children.map((c, i) => copyOf(c, subIssues[i]?.id ?? newId(), id)),
  ];
  const engine = engineFor(workspaceId);
  await engine.mutate(
    [{ op: "duplicate", model: "issue", data: { id, sourceId, subIssues } }],
    () => {
      inputs.forEach((input, i) => {
        engine.collections.issue.insert(optimisticIssue(workspaceId, input, i));
        for (const labelId of input.labelIds)
          engine.collections.issue_label.insert({
            id: newId(),
            workspaceId,
            issueId: input.id,
            labelId,
          });
      });
    },
  );
  return issuesStore.state.issues.find((i) => i.id === id);
}

export async function updateIssue(
  workspaceId: string,
  issueId: string,
  patch: UpdateIssueInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const prev = issuesStore.state.issues.find((i) => i.id === issueId) ?? null;
  const now = new Date().toISOString();
  await engine.mutate([{ op: "update", model: "issue", id: issueId, data: patch }], () => {
    engine.collections.issue.update(issueId, (draft: Draft) => {
      Object.assign(draft, patch, { updatedAt: now });
      // A hand-set SLA starts now, as the server will record it.
      if (patch.slaBreachesAt !== undefined) draft.slaStartedAt = patch.slaBreachesAt ? now : null;
      // An SLA replaces the due date, as on the server (IS13).
      if (patch.slaBreachesAt) draft.dueDate = null;
      if (patch.stateId && patch.stateId !== prev?.stateId)
        Object.assign(draft, lifecycle(patch.stateId, prev, now));
      // Mirrors the server: a new project clears the milestone, and moving to a team the
      // project isn't shared with leaves the project.
      if (patch.projectId !== undefined && patch.projectId !== prev?.projectId)
        draft.milestoneId = patch.milestoneId ?? null;
      const projectId = patch.projectId === undefined ? prev?.projectId : patch.projectId;
      // Cycles are per team; reaching started/completed may join the running cycle.
      if (patch.cycleId === undefined && prev) Object.assign(draft, cycleAfter(prev, patch));
      else if (prev && patch.stateId === undefined && !patch.teamId) {
        const stateId = stateAfterCycle(prev, patch.cycleId ?? null);
        if (stateId) Object.assign(draft, { stateId }, lifecycle(stateId, prev, now));
      }
      if (patch.teamId && patch.projectId === undefined && projectId) {
        const project = issuesStore.state.projects.find((p) => p.id === projectId);
        if (project && !project.teamIds.includes(patch.teamId)) {
          draft.projectId = null;
          draft.milestoneId = null;
        }
      }
    });
  });
}

export async function setIssueLabels(
  workspaceId: string,
  issueId: string,
  labelIds: string[],
): Promise<void> {
  const engine = engineFor(workspaceId);
  const wanted = new Set(labelIds);
  const current = issuesStore.state.issueLabels.filter((j) => j.issueId === issueId);
  const have = new Set(current.map((j) => j.labelId));
  await engine.mutate(
    [{ op: "setLabels", model: "issue", id: issueId, data: { labelIds } }],
    () => {
      for (const j of current)
        if (!wanted.has(j.labelId)) engine.collections.issue_label.delete(j.id);
      for (const labelId of wanted)
        if (!have.has(labelId))
          engine.collections.issue_label.insert({ id: newId(), workspaceId, issueId, labelId });
    },
  );
}

/** Add the viewer's reaction with this emoji, or take it back if it's already there. */
export async function toggleReaction(
  workspaceId: string,
  issueId: string,
  emoji: string,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId];
  if (!viewerId) return;
  const mine = issuesStore.state.reactions.find(
    (r) => r.issueId === issueId && r.userId === viewerId && r.emoji === emoji,
  );
  if (mine) {
    await engine.mutate([{ op: "delete", model: "issue_reaction", id: mine.id }], () => {
      engine.collections.issue_reaction.delete(mine.id);
    });
    return;
  }
  const id = newId();
  await engine.mutate(
    [{ op: "create", model: "issue_reaction", data: { id, issueId, emoji } }],
    () => {
      engine.collections.issue_reaction.insert({
        id,
        workspaceId,
        issueId,
        userId: viewerId,
        emoji,
        createdAt: new Date().toISOString(),
      });
    },
  );
}

/** Mirrors the server: sub-issues are detached, labels and relations go with the issue. */
export async function deleteIssue(workspaceId: string, issueId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  await engine.mutate([{ op: "delete", model: "issue", id: issueId }], () => {
    engine.collections.issue.delete(issueId);
    for (const child of s.issues.filter((i) => i.parentId === issueId))
      engine.collections.issue.update(child.id, (d: Draft) => {
        d.parentId = null;
      });
    for (const j of s.issueLabels.filter((j) => j.issueId === issueId))
      engine.collections.issue_label.delete(j.id);
    for (const r of s.reactions.filter((r) => r.issueId === issueId))
      engine.collections.issue_reaction.delete(r.id);
    for (const r of s.commentReactions.filter((r) => r.issueId === issueId))
      engine.collections.comment_reaction.delete(r.id);
    for (const c of s.comments.filter((c) => c.issueId === issueId))
      engine.collections.comment.delete(c.id);
    for (const r of s.relations.filter(
      (r) => r.issueId === issueId || r.relatedIssueId === issueId,
    ))
      engine.collections.issue_relation.delete(r.id);
  });
}

export async function createIssueRelation(
  workspaceId: string,
  input: Omit<IssueRelationInput, "id">,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const rel = { ...input, id: newId(), workspaceId };
  await engine.mutate([{ op: "create", model: "issue_relation", data: rel }], () => {
    engine.collections.issue_relation.insert(rel);
  });
}

export async function deleteIssueRelation(workspaceId: string, relationId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  await engine.mutate([{ op: "delete", model: "issue_relation", id: relationId }], () => {
    engine.collections.issue_relation.delete(relationId);
  });
}

/** A Tiptap document; the server checks it against the editor schema. */
type CommentBody = Record<string, unknown>;

/** What a comment goes on: an issue id, or a document (DOC17). */
export type CommentTarget = string | { documentId: string };

export async function createComment(
  workspaceId: string,
  target: CommentTarget,
  body: CommentBody,
  parentId: string | null = null,
  opts: { id?: string; anchorText?: string | null } = {},
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId];
  if (!viewerId) return;
  const id = opts.id ?? newId();
  const now = new Date().toISOString();
  const issueId = typeof target === "string" ? target : null;
  const documentId = typeof target === "string" ? null : target.documentId;
  const anchorText = parentId ? null : (opts.anchorText ?? null);
  await engine.mutate(
    [
      {
        op: "create",
        model: "comment",
        data: { id, issueId, documentId, anchorText, parentId, body },
      },
    ],
    () => {
      engine.collections.comment.insert({
        id,
        workspaceId,
        issueId,
        documentId,
        anchorText,
        parentId,
        userId: viewerId,
        body,
        createdAt: now,
        updatedAt: now,
        editedAt: null,
        resolvedAt: null,
        resolvedById: null,
      });
      // Mirrors the server: a reply reopens a resolved thread.
      const root = parentId ? issuesStore.state.comments.find((c) => c.id === parentId) : null;
      if (root?.resolvedAt)
        engine.collections.comment.update(root.id, (d: Draft) => {
          d.resolvedAt = null;
          d.resolvedById = null;
        });
    },
  );
}

/** Resolve or reopen the thread `rootId` starts. */
export async function resolveCommentThread(
  workspaceId: string,
  rootId: string,
  resolved: boolean,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId] ?? null;
  await engine.mutate([{ op: "resolve", model: "comment", id: rootId, data: { resolved } }], () => {
    engine.collections.comment.update(rootId, (d: Draft) => {
      d.resolvedAt = resolved ? new Date().toISOString() : null;
      d.resolvedById = resolved ? viewerId : null;
    });
  });
}

export async function updateComment(
  workspaceId: string,
  commentId: string,
  body: CommentBody,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const now = new Date().toISOString();
  await engine.mutate([{ op: "update", model: "comment", id: commentId, data: { body } }], () => {
    engine.collections.comment.update(commentId, (d: Draft) => {
      d.body = body;
      d.editedAt = now;
      d.updatedAt = now;
    });
  });
}

/** Mirrors the server: deleting a thread's first comment takes its replies and reactions too. */
export async function deleteComment(workspaceId: string, commentId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  const ids = new Set([
    commentId,
    ...s.comments.filter((c) => c.parentId === commentId).map((c) => c.id),
  ]);
  await engine.mutate([{ op: "delete", model: "comment", id: commentId }], () => {
    for (const r of s.commentReactions.filter((r) => ids.has(r.commentId)))
      engine.collections.comment_reaction.delete(r.id);
    for (const id of ids) engine.collections.comment.delete(id);
  });
}

export async function toggleCommentReaction(
  workspaceId: string,
  commentId: string,
  emoji: string,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  const viewerId = s.viewerId[workspaceId];
  const comment = s.comments.find((c) => c.id === commentId);
  if (!viewerId || !comment) return;
  const mine = s.commentReactions.find(
    (r) => r.commentId === commentId && r.userId === viewerId && r.emoji === emoji,
  );
  if (mine) {
    await engine.mutate([{ op: "delete", model: "comment_reaction", id: mine.id }], () => {
      engine.collections.comment_reaction.delete(mine.id);
    });
    return;
  }
  const id = newId();
  await engine.mutate(
    [{ op: "create", model: "comment_reaction", data: { id, commentId, emoji } }],
    () => {
      engine.collections.comment_reaction.insert({
        id,
        workspaceId,
        issueId: comment.issueId,
        documentId: comment.documentId,
        commentId,
        userId: viewerId,
        emoji,
        createdAt: new Date().toISOString(),
      });
    },
  );
}

export type TeamPatch = Partial<
  Pick<
    SyncedTeam,
    | "name"
    | "key"
    | "description"
    | "icon"
    | "color"
    | "autoCloseParent"
    | "autoCloseChildren"
    | "joinPolicy"
    | "memberManage"
    | "settingsManage"
  >
>;

export async function updateTeam(
  workspaceId: string,
  teamId: string,
  patch: TeamPatch,
): Promise<void> {
  const engine = engineFor(workspaceId);
  await engine.mutate([{ op: "update", model: "team", id: teamId, data: patch }], () => {
    engine.collections.team.update(teamId, (draft: Draft) => {
      // As the server does: the old key keeps resolving (links stay valid while this syncs).
      if (patch.key && patch.key !== draft.key)
        draft.previousKeys = [
          ...new Set([...(draft.previousKeys as string[]), draft.key as string]),
        ].filter((k: string) => k !== patch.key);
      Object.assign(draft, patch);
    });
  });
}
