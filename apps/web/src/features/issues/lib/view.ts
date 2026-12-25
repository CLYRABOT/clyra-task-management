import {
  DEFAULT_TEAM_VIEWS,
  evaluateFilter,
  type FilterCondition,
  type FilterNode,
  type SyncedIssue,
  type SyncedWorkflowState,
  stateTypesOf,
  TEAM_VIEWS,
  type TeamView,
  type WorkflowStateType,
} from "@clyra/domain";

/** The team pages; their filters live in @clyra/domain (T15) so saved views can reuse them. */
export const VIEWS = TEAM_VIEWS;
export type IssueView = TeamView;
export type IssueLayout = "list" | "board";

export const VIEW_LABELS: Record<IssueView, string> = {
  all: DEFAULT_TEAM_VIEWS.all.label,
  active: DEFAULT_TEAM_VIEWS.active.label,
  backlog: DEFAULT_TEAM_VIEWS.backlog.label,
};

export const VIEW_STATE_TYPES: Record<IssueView, WorkflowStateType[] | undefined> = {
  all: stateTypesOf(DEFAULT_TEAM_VIEWS.all.filter),
  active: stateTypesOf(DEFAULT_TEAM_VIEWS.active.filter),
  backlog: stateTypesOf(DEFAULT_TEAM_VIEWS.backlog.filter),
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

/** The toolbar's filters as AST conditions (an empty list adds none). */
export function filtersToAst(f: IssueFilters): FilterNode {
  const and: FilterCondition[] = [];
  if (f.stateIds.length) and.push({ field: "state.id", op: "in", value: f.stateIds });
  if (f.assigneeIds.length)
    and.push({
      field: "assignee.id",
      op: "in",
      value: f.assigneeIds.map((id) => (id === "none" ? null : id)),
    });
  if (f.priorities.length) and.push({ field: "priority", op: "in", value: f.priorities });
  if (f.labelIds.length) and.push({ field: "label.id", op: "in", value: f.labelIds });
  return { and };
}

/** Issues matching the toolbar filters, and the page's own filter when given. */
export function applyFilters(
  issues: SyncedIssue[],
  f: IssueFilters,
  lookups: {
    states: Map<string, SyncedWorkflowState>;
    labelsByIssue: Map<string, { id: string }[]>;
  },
  page?: FilterNode,
): SyncedIssue[] {
  const filter: FilterNode = { and: [...(page ? [page] : []), filtersToAst(f)] };
  return issues.filter((i) =>
    evaluateFilter(filter, {
      stateType: lookups.states.get(i.stateId)?.type ?? "backlog",
      stateId: i.stateId,
      assigneeId: i.assigneeId,
      priority: i.priority,
      labelIds: lookups.labelsByIssue.get(i.id)?.map((l) => l.id) ?? [],
    }),
  );
}
