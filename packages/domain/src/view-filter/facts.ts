/**
 * Readers that turn a synced issue or project into the facts a view filter matches. Whatever
 * the row doesn't carry (status types, labels, subscribers, a project's initiatives and health)
 * comes from lookups, so the browser and the server can each supply their own.
 */
import type { SyncedIssue, WorkflowStateType } from "../issue/index.ts";
import type { ProjectHealth, SyncedProject } from "../project/index.ts";
import type {
  ISSUE_DATE_FIELDS,
  ISSUE_SET_FIELDS,
  PROJECT_DATE_FIELDS,
  PROJECT_SET_FIELDS,
  ViewFilterFacts,
} from "./view-filter.ts";

type IssueSet = (typeof ISSUE_SET_FIELDS)[number];
type IssueDate = (typeof ISSUE_DATE_FIELDS)[number];
type ProjectSet = (typeof PROJECT_SET_FIELDS)[number];
type ProjectDate = (typeof PROJECT_DATE_FIELDS)[number];

export type IssueFactLookups = {
  stateType: (stateId: string) => WorkflowStateType | undefined;
  labelIds: (issueId: string) => readonly string[];
  subscriberIds?: (issueId: string) => readonly string[];
  /** `ENG-12`, so a text search finds identifiers too. */
  identifier?: (issue: SyncedIssue) => string;
};

const one = (v: string | null | undefined): string[] => (v ? [v] : []);

export function issueFilterFacts(
  issue: SyncedIssue,
  lookups: IssueFactLookups,
): ViewFilterFacts<IssueSet, IssueDate> {
  return {
    set: (field) => {
      switch (field) {
        case "status":
          return [issue.stateId];
        case "statusType":
          return one(lookups.stateType(issue.stateId));
        case "assignee":
          return one(issue.assigneeId);
        case "creator":
          return one(issue.creatorId);
        case "priority":
          return [String(issue.priority)];
        case "label":
          return lookups.labelIds(issue.id);
        case "project":
          return one(issue.projectId);
        case "cycle":
          return one(issue.cycleId);
        case "milestone":
          return one(issue.milestoneId);
        case "team":
          return [issue.teamId];
        case "parent":
          return one(issue.parentId);
        case "estimate":
          return issue.estimate === null ? [] : [String(issue.estimate)];
        case "subscriber":
          return lookups.subscriberIds?.(issue.id) ?? [];
      }
    },
    date: (field) => issue[field] ?? null,
    text: () => `${lookups.identifier?.(issue) ?? ""}\n${issue.title}`,
  };
}

export type ProjectFactLookups = {
  initiativeIds: (projectId: string) => readonly string[];
  health: (projectId: string) => ProjectHealth | null;
};

export function projectFilterFacts(
  project: SyncedProject,
  lookups: ProjectFactLookups,
): ViewFilterFacts<ProjectSet, ProjectDate> {
  return {
    set: (field) => {
      switch (field) {
        case "status":
          return [project.status];
        case "priority":
          return [String(project.priority)];
        case "lead":
          return one(project.leadId);
        case "member":
          return project.memberIds;
        case "creator":
          return one(project.creatorId);
        case "team":
          return project.teamIds;
        case "initiative":
          return lookups.initiativeIds(project.id);
        case "label":
          return project.labelIds;
        case "health":
          return one(lookups.health(project.id));
      }
    },
    date: (field) => project[field] ?? null,
    text: () => `${project.name}\n${project.summary ?? ""}`,
  };
}
