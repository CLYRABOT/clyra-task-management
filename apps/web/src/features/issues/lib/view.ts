import type { SyncedIssue, SyncedWorkflowState, WorkflowStateType } from "@clyra/domain";

export const VIEWS = ["all", "active", "backlog"] as const;
export type IssueView = (typeof VIEWS)[number];
export type IssueLayout = "list" | "board";

export const VIEW_LABELS: Record<IssueView, string> = {
  all: "All issues",
  active: "Active",
  backlog: "Backlog",
};

export const VIEW_STATE_TYPES: Record<IssueView, WorkflowStateType[] | undefined> = {
  all: undefined,
  active: ["unstarted", "started"],
  backlog: ["backlog"],
};

export function isIssueView(v: string): v is IssueView {
  return (VIEWS as readonly string[]).includes(v);
}

const TYPE_ORDER: WorkflowStateType[] = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
];

/** Columns/groups in Linear's order: by type, then by position. Triage is hidden for now. */
export function orderedStates(
  states: SyncedWorkflowState[],
  types?: WorkflowStateType[],
): SyncedWorkflowState[] {
  return states
    .filter((s) => s.type !== "triage" && (!types || types.includes(s.type)))
    .sort(
      (a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.position - b.position,
    );
}

/** How far along a "started" state is, among the team's started states (for the glyph). */
export function stateProgress(state: SyncedWorkflowState, states: SyncedWorkflowState[]): number {
  const started = states
    .filter((s) => s.type === "started")
    .sort((a, b) => a.position - b.position);
  const i = started.findIndex((s) => s.id === state.id);
  if (i < 0) return 0.5;
  return (i + 1) / (started.length + 1);
}

export type Ordering = "priority" | "updated" | "created" | "manual";

export const ORDERINGS: { value: Ordering; label: string }[] = [
  { value: "priority", label: "Priority" },
  { value: "updated", label: "Last updated" },
  { value: "created", label: "Created" },
  { value: "manual", label: "Manual" },
];

/** Priority sort puts "No priority" (0) last, like Linear. */
const rank = (p: number) => (p === 0 ? 5 : p);

export function sortIssues(issues: SyncedIssue[], ordering: Ordering): SyncedIssue[] {
  const xs = [...issues];
  switch (ordering) {
    case "priority":
      return xs.sort((a, b) => rank(a.priority) - rank(b.priority) || b.number - a.number);
    case "updated":
      return xs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    case "created":
      return xs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case "manual":
      return xs.sort((a, b) => a.sortOrder - b.sortOrder);
  }
}

export type IssueFilters = {
  stateIds: string[];
  /** "none" matches unassigned. */
  assigneeIds: string[];
  priorities: number[];
  labelIds: string[];
};

export const EMPTY_FILTERS: IssueFilters = {
  stateIds: [],
  assigneeIds: [],
  priorities: [],
  labelIds: [],
};

export function filterCount(f: IssueFilters): number {
  return f.stateIds.length + f.assigneeIds.length + f.priorities.length + f.labelIds.length;
}

export function applyFilters(
  issues: SyncedIssue[],
  f: IssueFilters,
  labelsByIssue: Map<string, { id: string }[]>,
): SyncedIssue[] {
  return issues.filter(
    (i) =>
      (f.stateIds.length === 0 || f.stateIds.includes(i.stateId)) &&
      (f.assigneeIds.length === 0 || f.assigneeIds.includes(i.assigneeId ?? "none")) &&
      (f.priorities.length === 0 || f.priorities.includes(i.priority)) &&
      (f.labelIds.length === 0 ||
        f.labelIds.some((l) => labelsByIssue.get(i.id)?.some((x) => x.id === l))),
  );
}
