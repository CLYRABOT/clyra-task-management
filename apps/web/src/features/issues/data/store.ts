/**
 * Local issue store, filled by the sync engine (sync.ts). Components never read it
 * directly; they go through hooks.ts (reads) and mutations.ts (writes).
 */

import type {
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
} from "@clyra/domain";
import { Store } from "@tanstack/react-store";

export type WorkspaceData = {
  teams: SyncedTeam[];
  states: SyncedWorkflowState[];
  issues: SyncedIssue[];
  labels: SyncedLabel[];
  issueLabels: SyncedIssueLabel[];
  users: SyncedUser[];
  relations: SyncedIssueRelation[];
  reactions: SyncedIssueReaction[];
  comments: SyncedComment[];
  commentReactions: SyncedCommentReaction[];
  projects: SyncedProject[];
  milestones: SyncedMilestone[];
  projectDependencies: SyncedProjectDependency[];
  projectLabels: SyncedProjectLabel[];
  projectUpdates: SyncedProjectUpdate[];
  projectUpdateReactions: SyncedProjectUpdateReaction[];
  cycles: SyncedCycle[];
  teamMembers: SyncedTeamMember[];
  teamResources: SyncedTeamResource[];
  initiatives: SyncedInitiative[];
  initiativeParents: SyncedInitiativeParent[];
  initiativeProjects: SyncedInitiativeProject[];
  initiativeUpdates: SyncedInitiativeUpdate[];
  favorites: SyncedFavorite[];
  favoriteFolders: SyncedFavoriteFolder[];
  subscriptions: SyncedSubscription[];
  teamNotificationSettings: SyncedTeamNotificationSetting[];
  notifications: SyncedNotification[];
  initiativeUpdateReactions: SyncedInitiativeUpdateReaction[];
  documents: SyncedDocument[];
  documentMembers: SyncedDocumentMember[];
  documentViews: SyncedDocumentView[];
  documentPins: SyncedDocumentPin[];
  reminders: SyncedReminder[];
  views: SyncedView[];
  viewSubscriptions: SyncedViewSubscription[];
};

export type IssuesState = WorkspaceData & {
  /** Workspaces whose data is loaded. */
  loaded: Record<string, true>;
  /** The signed-in user per workspace (creator of new issues). */
  viewerId: Record<string, string>;
};

export const issuesStore = new Store<IssuesState>({
  loaded: {},
  viewerId: {},
  teams: [],
  states: [],
  issues: [],
  labels: [],
  issueLabels: [],
  users: [],
  relations: [],
  reactions: [],
  comments: [],
  commentReactions: [],
  projects: [],
  milestones: [],
  projectDependencies: [],
  projectLabels: [],
  projectUpdates: [],
  projectUpdateReactions: [],
  cycles: [],
  teamMembers: [],
  teamResources: [],
  initiatives: [],
  initiativeParents: [],
  initiativeProjects: [],
  initiativeUpdates: [],
  favorites: [],
  favoriteFolders: [],
  subscriptions: [],
  teamNotificationSettings: [],
  notifications: [],
  initiativeUpdateReactions: [],
  documents: [],
  documentMembers: [],
  documentViews: [],
  documentPins: [],
  reminders: [],
  views: [],
  viewSubscriptions: [],
});
