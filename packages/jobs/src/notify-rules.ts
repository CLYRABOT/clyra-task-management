/**
 * Who could be told about an outbox event, and why: pure rules over the event and a few facts
 * the job loads (subscribers, team bell settings, thread participants). `createNotifications`
 * then drops the actor, people who can't see the thing and categories turned off, and keeps one
 * notification per person.
 */
import type { NotificationCandidate, OutboxEvent } from "@clyra/commands";

export type NotifyFacts = {
  /** People actively subscribed to the issue, project, initiative or document. */
  subscribers: readonly string[];
  /** People whose team bell asks for new issues (on the issue's current team). */
  teamIssueAdded: readonly string[];
  /** People whose team bell asks for completed or canceled issues. */
  teamIssueDone: readonly string[];
  /** Workflow state types by id, for the states an event mentions. */
  stateTypes: Readonly<Record<string, string>>;
  /** Authors in a comment's thread (the parent and its replies), for replies. */
  threadParticipants: readonly string[];
  /** A project's lead and members, for project updates. */
  projectPeople: readonly string[];
  /** An initiative's owner, for initiative updates. */
  initiativeOwner: string | null;
};

export const NO_FACTS: NotifyFacts = {
  subscribers: [],
  teamIssueAdded: [],
  teamIssueDone: [],
  stateTypes: {},
  threadParticipants: [],
  projectPeople: [],
  initiativeOwner: null,
};

/** Linear's priority scale: 1 is urgent. */
const URGENT = 1;

const isClosed = (type: string | undefined) => type === "completed" || type === "canceled";

export function notificationCandidates(
  event: OutboxEvent,
  facts: NotifyFacts,
): NotificationCandidate[] {
  const out: NotificationCandidate[] = [];
  const add = (
    users: readonly (string | null | undefined)[],
    c: Omit<NotificationCandidate, "userId">,
  ) => {
    for (const userId of users) if (userId) out.push({ userId, ...c });
  };
  switch (event.topic) {
    case "issue.created": {
      const { issueId, assigneeId } = event.payload;
      add([assigneeId], { type: "issue_assigned", issueId });
      add(facts.teamIssueAdded, { type: "team_issue_added", issueId });
      break;
    }
    case "issue.updated": {
      const { issueId, changes } = event.payload;
      const assignee = changes.assigneeId?.to;
      if (typeof assignee === "string") add([assignee], { type: "issue_assigned", issueId });
      const state = changes.stateId;
      if (state && typeof state.to === "string") {
        const data = { fromStateId: state.from ?? null, toStateId: state.to };
        add(facts.subscribers, { type: "issue_status", issueId, data });
        if (isClosed(facts.stateTypes[state.to]))
          add(facts.teamIssueDone, { type: "team_issue_done", issueId, data });
      }
      if (changes.priority && changes.priority.to === URGENT)
        add(facts.subscribers, { type: "issue_priority_urgent", issueId });
      // Moved here from another team: new to this team's watchers.
      if (changes.teamId) add(facts.teamIssueAdded, { type: "team_issue_added", issueId });
      break;
    }
    case "comment.created": {
      const { issueId, documentId, commentId, parentId, mentionedUserIds } = event.payload;
      if (documentId) {
        add(mentionedUserIds, { type: "document_mentioned", documentId, commentId });
        if (parentId)
          add(facts.threadParticipants, { type: "document_comment_reply", documentId, commentId });
        add(facts.subscribers, { type: "document_comment", documentId, commentId });
      } else if (issueId) {
        add(mentionedUserIds, { type: "issue_mentioned", issueId, commentId });
        if (parentId)
          add(facts.threadParticipants, { type: "issue_comment_reply", issueId, commentId });
        add(facts.subscribers, { type: "issue_comment", issueId, commentId });
      }
      break;
    }
    case "comment.updated": {
      const { issueId, documentId, commentId, mentionedUserIds } = event.payload;
      if (documentId) add(mentionedUserIds, { type: "document_mentioned", documentId, commentId });
      else if (issueId) add(mentionedUserIds, { type: "issue_mentioned", issueId, commentId });
      break;
    }
    case "richdoc.saved": {
      const { issueId, documentId, mentionedUserIds } = event.payload;
      if (issueId && mentionedUserIds) add(mentionedUserIds, { type: "issue_mentioned", issueId });
      if (documentId && mentionedUserIds)
        add(mentionedUserIds, { type: "document_mentioned", documentId });
      break;
    }
    case "document.shared": {
      const { documentId, principalId } = event.payload;
      add([principalId], { type: "document_shared", documentId });
      break;
    }
    case "document.changed": {
      const { documentId } = event.payload;
      add(facts.subscribers, { type: "document_changed", documentId });
      break;
    }
    case "project_update.created": {
      const { projectId, updateId } = event.payload;
      add([...facts.subscribers, ...facts.projectPeople], {
        type: "project_update",
        projectId,
        projectUpdateId: updateId,
      });
      break;
    }
    case "initiative_update.created": {
      const { initiativeId, updateId } = event.payload;
      add([...facts.subscribers, facts.initiativeOwner], {
        type: "initiative_update",
        initiativeId,
        initiativeUpdateId: updateId,
      });
      break;
    }
    default:
      break;
  }
  return out;
}
