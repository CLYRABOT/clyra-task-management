import {
  DEFAULT_TEAM_VIEWS,
  evaluateFilter,
  type FilterCondition,
  type FilterNode,
  type ISSUE_SET_FIELDS,
  type IssueViewFilter,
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

export type IssueFilters = {
  stateIds: string[];
  /** "none" matches unassigned. */
  assigneeIds: string[];
  priorities: number[];
  labelIds: string[];
  /** "none" matches issues without a project. Applied here, as the filter AST has no project. */
  projectIds: string[];
};

export const EMPTY_FILTERS: IssueFilters = {
  stateIds: [],
  assigneeIds: [],
  priorities: [],
  labelIds: [],
  projectIds: [],
};

export function filterCount(f: IssueFilters): number {
  return (
    f.stateIds.length +
    f.assigneeIds.length +
    f.priorities.length +
    f.labelIds.length +
    f.projectIds.length
  );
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
  const projects = new Set(f.projectIds);
  return issues.filter(
    (i) =>
      (projects.size === 0 || projects.has(i.projectId ?? "none")) &&
      evaluateFilter(filter, {
        stateType: lookups.states.get(i.stateId)?.type ?? "backlog",
        stateId: i.stateId,
        assigneeId: i.assigneeId,
        priority: i.priority,
        labelIds: lookups.labelsByIssue.get(i.id)?.map((l) => l.id) ?? [],
      }),
  );
}

/**
 * The toolbar's filters as a view filter (V1), so a filtered list can be saved as a view. The
 * toolbar's "none" (no assignee, no project) becomes the view filter's "none".
 */
export function filtersToViewFilter(f: IssueFilters): IssueViewFilter {
  const children: IssueViewFilter["children"] = [];
  const add = (field: (typeof ISSUE_SET_FIELDS)[number], values: string[]) => {
    if (values.length) children.push({ kind: "set", field, op: "is", values });
  };
  add("status", f.stateIds);
  add("assignee", f.assigneeIds);
  add("priority", f.priorities.map(String));
  add("label", f.labelIds);
  add("project", f.projectIds);
  return { kind: "group", combinator: "and", children };
}

/** A team page as a view filter: the team, the tab's state types, then the toolbar's filters. */
export function teamPageViewFilter(
  teamId: string,
  view: IssueView,
  f: IssueFilters,
): IssueViewFilter {
  const types = VIEW_STATE_TYPES[view];
  const extra = filtersToViewFilter(f).children;
  return {
    kind: "group",
    combinator: "and",
    children: [
      { kind: "set", field: "team", op: "is", values: [teamId] },
      ...(types
        ? [{ kind: "set" as const, field: "statusType" as const, op: "is" as const, values: types }]
        : []),
      ...extra,
    ],
  };
}

/** My issues' tabs as view filters; "me" stays whoever opens the view. */
export function myIssuesViewFilter(tab: "assigned" | "created" | "subscribed"): IssueViewFilter {
  const field = tab === "assigned" ? "assignee" : tab === "created" ? "creator" : "subscriber";
  return {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field, op: "is", values: ["me"] }],
  };
}
