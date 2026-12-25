/**
 * Row → synced model. Every sync action that inserts a row carries the full model in exactly the
 * shape clients store (the `Synced*` types in @clyra/domain), so bootstrap and deltas agree.
 */
import type { schema } from "@clyra/db";
import type {
  DateResolution,
  InitiativeStatus,
  NotificationType,
  Priority,
  ProjectHealth,
  ProjectStatus,
  SubscriptionReason,
  SyncedComment,
  SyncedCommentReaction,
  SyncedCycle,
  SyncedDocument,
  SyncedDocumentMember,
  SyncedDocumentPin,
  SyncedDocumentView,
  SyncedFavorite,
  SyncedFavoriteFolder,
  SyncedInitiative,
  SyncedInitiativeParent,
  SyncedInitiativeProject,
  SyncedInitiativeUpdate,
  SyncedInitiativeUpdateReaction,
  SyncedIssue,
  SyncedIssueLabel,
  SyncedIssueReaction,
  SyncedIssueRelation,
  SyncedLabel,
  SyncedMilestone,
  SyncedNotification,
  SyncedProject,
  SyncedProjectDependency,
  SyncedProjectLabel,
  SyncedProjectUpdate,
  SyncedProjectUpdateReaction,
  SyncedReminder,
  SyncedSubscription,
  SyncedTeam,
  SyncedTeamMember,
  SyncedTeamNotificationSetting,
  SyncedTeamResource,
  SyncedUser,
  SyncedView,
  SyncedViewSubscription,
  SyncedWorkflowState,
  ViewFilterGroup,
} from "@clyra/domain";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

/** Model names used in sync actions, bootstrap lines and the client store. */
export const MODELS = {
  team: "team",
  teamMember: "team_member",
  teamResource: "team_resource",
  workflowState: "workflow_state",
  user: "user",
  label: "label",
  issue: "issue",
  issueLabel: "issue_label",
  issueRelation: "issue_relation",
  issueReaction: "issue_reaction",
  comment: "comment",
  commentReaction: "comment_reaction",
  project: "project",
  projectMilestone: "project_milestone",
  projectDependency: "project_dependency",
  projectLabel: "project_label",
  projectUpdate: "project_update",
  projectUpdateReaction: "project_update_reaction",
  issueHistory: "issue_history",
  cycle: "cycle",
  initiative: "initiative",
  initiativeParent: "initiative_parent",
  initiativeProject: "initiative_project",
  initiativeUpdate: "initiative_update",
  initiativeUpdateReaction: "initiative_update_reaction",
  favorite: "favorite",
  favoriteFolder: "favorite_folder",
  subscription: "subscription",
  teamNotificationSetting: "team_notification_setting",
  notification: "notification",
  document: "document",
  documentMember: "document_member",
  documentView: "document_view",
  documentPin: "document_pin",
  reminder: "reminder",
  view: "view",
  viewSubscription: "view_subscription",
} as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toSyncedTeam = (t: Row<typeof schema.team>): SyncedTeam => ({
  id: t.id,
  workspaceId: t.workspaceId,
  name: t.name,
  key: t.key,
  previousKeys: t.previousKeys,
  description: t.description,
  icon: t.icon,
  color: t.color,
  private: t.private,
  timeZone: t.timeZone,
  cyclesEnabled: t.cyclesEnabled,
  cycleDurationWeeks: t.cycleDurationWeeks,
  cycleStartDay: t.cycleStartDay,
  cycleCooldownWeeks: t.cycleCooldownWeeks,
  cycleUpcomingCount: t.cycleUpcomingCount,
  cycleAutoAddStarted: t.cycleAutoAddStarted,
  cycleAutoAddCompleted: t.cycleAutoAddCompleted,
  cycleRemoveToBacklog: t.cycleRemoveToBacklog,
  parentId: t.parentId,
  subAccess: t.subAccess,
  inheritStates: t.inheritStates,
  inheritEstimates: t.inheritEstimates,
  autoCloseParent: t.autoCloseParent,
  autoCloseChildren: t.autoCloseChildren,
  joinPolicy: t.joinPolicy,
  memberManage: t.memberManage,
  settingsManage: t.settingsManage,
  docLinkSharing: t.docLinkSharing,
  docLinkSharers: t.docLinkSharers,
  retiredAt: t.retiredAt?.toISOString() ?? null,
  createdAt: t.createdAt.toISOString(),
});

export const toSyncedTeamResource = (r: Row<typeof schema.teamResource>): SyncedTeamResource => ({
  id: r.id,
  workspaceId: r.workspaceId,
  teamId: r.teamId,
  kind: r.kind,
  url: r.url,
  title: r.title,
  targetId: r.targetId,
  sortOrder: r.sortOrder,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedCycle = (c: Row<typeof schema.cycle>): SyncedCycle => ({
  id: c.id,
  workspaceId: c.workspaceId,
  teamId: c.teamId,
  number: c.number,
  name: c.name,
  description: c.description,
  startsOn: c.startsOn,
  endsOn: c.endsOn,
  completedAt: iso(c.completedAt),
  stats: c.stats ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export const toSyncedTeamMember = (m: Row<typeof schema.teamMember>): SyncedTeamMember => ({
  id: m.id,
  workspaceId: m.workspaceId,
  teamId: m.teamId,
  principalId: m.principalId,
  role: m.role,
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
  description: l.description,
  parentId: l.parentId,
  isGroup: l.isGroup,
  archivedAt: l.archivedAt?.toISOString() ?? null,
  createdAt: l.createdAt.toISOString(),
});

export const toSyncedIssue = (i: Omit<Row<typeof schema.issue>, "searchVector">): SyncedIssue => ({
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
  projectId: i.projectId,
  milestoneId: i.milestoneId,
  cycleId: i.cycleId,
  sortOrder: i.sortOrder,
  startedAt: iso(i.startedAt),
  completedAt: iso(i.completedAt),
  canceledAt: iso(i.canceledAt),
  slaStartedAt: iso(i.slaStartedAt),
  slaBreachesAt: iso(i.slaBreachesAt),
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

export const toSyncedComment = (
  c: Omit<Row<typeof schema.comment>, "searchVector">,
): SyncedComment => ({
  id: c.id,
  workspaceId: c.workspaceId,
  issueId: c.issueId,
  documentId: c.documentId,
  anchorText: c.anchorText,
  parentId: c.parentId,
  userId: c.userId,
  body: c.body as Record<string, unknown>,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
  editedAt: iso(c.editedAt),
  resolvedAt: iso(c.resolvedAt),
  resolvedById: c.resolvedById,
});

export const toSyncedCommentReaction = (
  r: Row<typeof schema.commentReaction>,
): SyncedCommentReaction => ({
  id: r.id,
  workspaceId: r.workspaceId,
  issueId: r.issueId,
  documentId: r.documentId,
  commentId: r.commentId,
  userId: r.userId,
  emoji: r.emoji,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedProject = (
  p: Row<typeof schema.project>,
  links: { teamIds: string[]; memberIds: string[]; labelIds: string[] },
): SyncedProject => ({
  id: p.id,
  workspaceId: p.workspaceId,
  name: p.name,
  summary: p.summary,
  icon: p.icon,
  color: p.color,
  status: p.status as ProjectStatus,
  priority: p.priority,
  leadId: p.leadId,
  creatorId: p.creatorId,
  teamIds: links.teamIds,
  memberIds: links.memberIds,
  labelIds: links.labelIds,
  startDate: p.startDate,
  startDateResolution: p.startDateResolution as DateResolution | null,
  targetDate: p.targetDate,
  targetDateResolution: p.targetDateResolution as DateResolution | null,
  sortOrder: p.sortOrder,
  description: p.description,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
  startedAt: iso(p.startedAt),
  completedAt: iso(p.completedAt),
  canceledAt: iso(p.canceledAt),
});

export const toSyncedMilestone = (m: Row<typeof schema.projectMilestone>): SyncedMilestone => ({
  id: m.id,
  workspaceId: m.workspaceId,
  projectId: m.projectId,
  name: m.name,
  description: m.description,
  targetDate: m.targetDate,
  targetDateResolution: m.targetDateResolution as DateResolution | null,
  sortOrder: m.sortOrder,
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
});

export const toSyncedProjectDependency = (
  d: Row<typeof schema.projectDependency>,
): SyncedProjectDependency => ({
  id: d.id,
  workspaceId: d.workspaceId,
  projectId: d.projectId,
  blockedById: d.blockedById,
  createdAt: d.createdAt.toISOString(),
});

export const toSyncedProjectLabel = (l: Row<typeof schema.projectLabel>): SyncedProjectLabel => ({
  id: l.id,
  workspaceId: l.workspaceId,
  name: l.name,
  color: l.color,
  description: l.description,
  createdAt: l.createdAt.toISOString(),
});

export const toSyncedProjectUpdate = (
  u: Row<typeof schema.projectUpdate>,
): SyncedProjectUpdate => ({
  id: u.id,
  workspaceId: u.workspaceId,
  projectId: u.projectId,
  userId: u.userId,
  health: u.health as ProjectHealth,
  body: u.body as Record<string, unknown>,
  createdAt: u.createdAt.toISOString(),
  updatedAt: u.updatedAt.toISOString(),
  editedAt: iso(u.editedAt),
});

export const toSyncedProjectUpdateReaction = (
  r: Row<typeof schema.projectUpdateReaction>,
): SyncedProjectUpdateReaction => ({
  id: r.id,
  workspaceId: r.workspaceId,
  projectId: r.projectId,
  updateId: r.updateId,
  userId: r.userId,
  emoji: r.emoji,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedIssueLabel = (
  l: Pick<Row<typeof schema.issueLabel>, "id" | "workspaceId" | "issueId" | "labelId">,
): SyncedIssueLabel => ({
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
  m: {
    workspaceId: string;
    principalId: string;
    role: SyncedUser["role"];
    status?: SyncedUser["status"] | undefined;
  },
  u:
    | { name: string; image: string | null; timeZone?: string | null; username?: string | null }
    | undefined,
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
    username: u?.username ?? null,
    status: m.status ?? "active",
  };
}

export const toSyncedInitiative = (
  i: Row<typeof schema.initiative>,
  labelIds: readonly string[],
): SyncedInitiative => ({
  id: i.id,
  workspaceId: i.workspaceId,
  number: i.number,
  name: i.name,
  summary: i.summary,
  description: i.description,
  icon: i.icon,
  color: i.color,
  status: i.status as InitiativeStatus,
  priority: i.priority,
  ownerId: i.ownerId,
  creatorId: i.creatorId,
  labelIds: [...labelIds].sort(),
  targetDate: i.targetDate,
  targetDateResolution: i.targetDateResolution as DateResolution | null,
  sortOrder: i.sortOrder,
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
  startedAt: iso(i.startedAt),
  completedAt: iso(i.completedAt),
  canceledAt: iso(i.canceledAt),
});

export const toSyncedInitiativeParent = (
  p: Row<typeof schema.initiativeParent>,
): SyncedInitiativeParent => ({
  id: p.id,
  workspaceId: p.workspaceId,
  initiativeId: p.initiativeId,
  parentId: p.parentId,
});

export const toSyncedInitiativeProject = (
  p: Row<typeof schema.initiativeProject>,
): SyncedInitiativeProject => ({
  id: p.id,
  workspaceId: p.workspaceId,
  initiativeId: p.initiativeId,
  projectId: p.projectId,
});

export const toSyncedInitiativeUpdate = (
  u: Row<typeof schema.initiativeUpdate>,
): SyncedInitiativeUpdate => ({
  id: u.id,
  workspaceId: u.workspaceId,
  initiativeId: u.initiativeId,
  userId: u.userId,
  health: u.health as ProjectHealth,
  body: u.body as Record<string, unknown>,
  createdAt: u.createdAt.toISOString(),
  updatedAt: u.updatedAt.toISOString(),
  editedAt: iso(u.editedAt),
});

export const toSyncedInitiativeUpdateReaction = (
  r: Row<typeof schema.initiativeUpdateReaction>,
): SyncedInitiativeUpdateReaction => ({
  id: r.id,
  workspaceId: r.workspaceId,
  initiativeId: r.initiativeId,
  updateId: r.updateId,
  userId: r.userId,
  emoji: r.emoji,
  createdAt: r.createdAt.toISOString(),
});

export const toSyncedFavorite = (f: Row<typeof schema.favorite>): SyncedFavorite => ({
  id: f.id,
  workspaceId: f.workspaceId,
  userId: f.userId,
  folderId: f.folderId,
  sortOrder: f.sortOrder,
  kind: f.kind,
  issueId: f.issueId,
  projectId: f.projectId,
  initiativeId: f.initiativeId,
  cycleId: f.cycleId,
  teamId: f.teamId,
  documentId: f.documentId,
  viewId: f.viewId,
  view: f.view,
  createdAt: f.createdAt.toISOString(),
});

export const toSyncedFavoriteFolder = (
  f: Row<typeof schema.favoriteFolder>,
): SyncedFavoriteFolder => ({
  id: f.id,
  workspaceId: f.workspaceId,
  userId: f.userId,
  name: f.name,
  sortOrder: f.sortOrder,
  createdAt: f.createdAt.toISOString(),
});

export const toSyncedSubscription = (s: Row<typeof schema.subscription>): SyncedSubscription => ({
  id: s.id,
  workspaceId: s.workspaceId,
  userId: s.userId,
  issueId: s.issueId,
  projectId: s.projectId,
  initiativeId: s.initiativeId,
  documentId: s.documentId,
  reason: s.reason as SubscriptionReason,
  active: s.active,
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
});

export const toSyncedTeamNotificationSetting = (
  t: Row<typeof schema.teamNotificationSetting>,
): SyncedTeamNotificationSetting => ({
  id: t.id,
  workspaceId: t.workspaceId,
  userId: t.userId,
  teamId: t.teamId,
  issueAdded: t.issueAdded,
  issueDone: t.issueDone,
  updatedAt: t.updatedAt.toISOString(),
});

export const toSyncedNotification = (n: Row<typeof schema.notification>): SyncedNotification => ({
  id: n.id,
  workspaceId: n.workspaceId,
  userId: n.userId,
  actorId: n.actorId,
  type: n.type as NotificationType,
  issueId: n.issueId,
  commentId: n.commentId,
  projectId: n.projectId,
  initiativeId: n.initiativeId,
  projectUpdateId: n.projectUpdateId,
  initiativeUpdateId: n.initiativeUpdateId,
  documentId: n.documentId,
  data: (n.data ?? {}) as Record<string, unknown>,
  readAt: n.readAt?.toISOString() ?? null,
  snoozedUntil: n.snoozedUntil?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

export const toSyncedDocument = (d: Row<typeof schema.document>): SyncedDocument => ({
  id: d.id,
  workspaceId: d.workspaceId,
  title: d.title,
  icon: d.icon,
  parentId: d.parentId,
  rootId: d.rootId,
  depth: d.depth,
  sortOrder: d.sortOrder,
  container: d.container,
  teamId: d.teamId,
  projectId: d.projectId,
  initiativeId: d.initiativeId,
  issueId: d.issueId,
  ownerId: d.ownerId,
  linkAccess: d.linkAccess,
  publicAccess: d.publicAccess,
  creatorId: d.creatorId,
  lastEditedAt: iso(d.lastEditedAt),
  lastEditedBy: d.lastEditedBy,
  deletedAt: iso(d.deletedAt),
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});

export const toSyncedDocumentMember = (
  m: Row<typeof schema.documentMember>,
): SyncedDocumentMember => ({
  id: m.id,
  workspaceId: m.workspaceId,
  documentId: m.documentId,
  principalId: m.principalId,
  role: m.role,
});

export const toSyncedDocumentView = (v: Row<typeof schema.documentView>): SyncedDocumentView => ({
  id: v.id,
  workspaceId: v.workspaceId,
  userId: v.userId,
  documentId: v.documentId,
  viewedAt: v.viewedAt.toISOString(),
  viaLink: v.viaLink,
});

export const toSyncedDocumentPin = (p: Row<typeof schema.documentPin>): SyncedDocumentPin => ({
  id: p.id,
  workspaceId: p.workspaceId,
  userId: p.userId,
  documentId: p.documentId,
  sortOrder: p.sortOrder,
});

export const toSyncedReminder = (r: Row<typeof schema.reminder>): SyncedReminder => ({
  id: r.id,
  workspaceId: r.workspaceId,
  userId: r.userId,
  issueId: r.issueId,
  documentId: r.documentId,
  remindAt: r.remindAt.toISOString(),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export const toSyncedView = (v: Row<typeof schema.view>): SyncedView => ({
  id: v.id,
  workspaceId: v.workspaceId,
  kind: v.kind,
  scope: v.scope,
  teamId: v.teamId,
  ownerId: v.ownerId,
  creatorId: v.creatorId,
  name: v.name,
  description: v.description,
  icon: v.icon,
  color: v.color,
  filter: v.filter as ViewFilterGroup,
  display: (v.display ?? {}) as Record<string, unknown>,
  sortOrder: v.sortOrder,
  contextual: v.contextual,
  deletedAt: iso(v.deletedAt),
  createdAt: v.createdAt.toISOString(),
  updatedAt: v.updatedAt.toISOString(),
});

export const toSyncedViewSubscription = (
  s: Row<typeof schema.viewSubscription>,
): SyncedViewSubscription => ({
  id: s.id,
  workspaceId: s.workspaceId,
  viewId: s.viewId,
  userId: s.userId,
  onAdded: s.onAdded,
  onDone: s.onDone,
  createdAt: s.createdAt.toISOString(),
});
