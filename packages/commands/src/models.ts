/**
 * Row → synced model. Every sync action that inserts a row carries the full model in exactly the
 * shape clients store (the `Synced*` types in @clyra/domain), so bootstrap and deltas agree.
 */
import type { schema } from "@clyra/db";
import type {
  Priority,
  SyncedComment,
  SyncedCommentReaction,
  SyncedIssue,
  SyncedIssueLabel,
  SyncedIssueReaction,
  SyncedIssueRelation,
  SyncedLabel,
  SyncedTeam,
  SyncedTeamMember,
  SyncedUser,
  SyncedWorkflowState,
} from "@clyra/domain";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

/** Model names used in sync actions, bootstrap lines and the client store. */
export const MODELS = {
  team: "team",
  teamMember: "team_member",
  workflowState: "workflow_state",
  user: "user",
  label: "label",
  issue: "issue",
  issueLabel: "issue_label",
  issueRelation: "issue_relation",
  issueReaction: "issue_reaction",
  comment: "comment",
  commentReaction: "comment_reaction",
  issueHistory: "issue_history",
} as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toSyncedTeam = (t: Row<typeof schema.team>): SyncedTeam => ({
  id: t.id,
  workspaceId: t.workspaceId,
  name: t.name,
  key: t.key,
  icon: t.icon,
  color: t.color,
  private: t.private,
});

export const toSyncedTeamMember = (m: Row<typeof schema.teamMember>): SyncedTeamMember => ({
  id: m.id,
  workspaceId: m.workspaceId,
  teamId: m.teamId,
  principalId: m.principalId,
});

export const toSyncedState = (s: Row<typeof schema.workflowState>): SyncedWorkflowState => ({
  id: s.id,
  workspaceId: s.workspaceId,
  teamId: s.teamId,
  name: s.name,
  type: s.type,
  color: s.color,
  position: s.position,
});

export const toSyncedLabel = (l: Row<typeof schema.label>): SyncedLabel => ({
  id: l.id,
  workspaceId: l.workspaceId,
  teamId: l.teamId,
  name: l.name,
  color: l.color,
});

export const toSyncedIssue = (i: Row<typeof schema.issue>): SyncedIssue => ({
  id: i.id,
  workspaceId: i.workspaceId,
  teamId: i.teamId,
  number: i.number,
  title: i.title,
  description: i.description,
  stateId: i.stateId,
  assigneeId: i.assigneeId,
  creatorId: i.creatorId,
  priority: i.priority as Priority,
  estimate: i.estimate,
  parentId: i.parentId,
  dueDate: i.dueDate,
  sortOrder: i.sortOrder,
  startedAt: iso(i.startedAt),
  completedAt: iso(i.completedAt),
  canceledAt: iso(i.canceledAt),
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
});

export const toSyncedReaction = (r: Row<typeof schema.issueReaction>): SyncedIssueReaction => ({
  id: r.id,
  workspaceId: r.workspaceId,
  issueId: r.issueId,
  userId: r.userId,
  emoji: r.emoji,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedComment = (c: Row<typeof schema.comment>): SyncedComment => ({
  id: c.id,
  workspaceId: c.workspaceId,
  issueId: c.issueId,
  parentId: c.parentId,
  userId: c.userId,
  body: c.body as Record<string, unknown>,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
  editedAt: iso(c.editedAt),
});

export const toSyncedCommentReaction = (
  r: Row<typeof schema.commentReaction>,
): SyncedCommentReaction => ({
  id: r.id,
  workspaceId: r.workspaceId,
  issueId: r.issueId,
  commentId: r.commentId,
  userId: r.userId,
  emoji: r.emoji,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedIssueLabel = (l: Row<typeof schema.issueLabel>): SyncedIssueLabel => ({
  id: l.id,
  workspaceId: l.workspaceId,
  issueId: l.issueId,
  labelId: l.labelId,
});

export const toSyncedRelation = (r: Row<typeof schema.issueRelation>): SyncedIssueRelation => ({
  id: r.id,
  workspaceId: r.workspaceId,
  issueId: r.issueId,
  relatedIssueId: r.relatedIssueId,
  type: r.type,
});

export function toSyncedUser(
  m: { workspaceId: string; principalId: string; role: SyncedUser["role"] },
  u: { name: string; image: string | null; timeZone?: string | null } | undefined,
): SyncedUser {
  const name = u?.name ?? "Unknown";
  return {
    id: m.principalId,
    workspaceId: m.workspaceId,
    name,
    displayName: name.split(" ")[0] ?? name,
    image: u?.image ?? null,
    role: m.role,
    timeZone: u?.timeZone ?? null,
  };
}
