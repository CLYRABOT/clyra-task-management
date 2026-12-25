/**
 * Display options for issue lists and boards (grouping, ordering, which issues and properties
 * show), and the pure functions that apply them. Kept free of React so they're unit-tested.
 */
import {
  PRIORITIES,
  type SyncedCycle,
  type SyncedIssue,
  type SyncedLabel,
  type SyncedProject,
  type SyncedUser,
  type SyncedWorkflowState,
  type WorkflowStateType,
} from "@clyra/domain";

export type Grouping =
  "none" | "status" | "statusType" | "assignee" | "project" | "priority" | "label" | "cycle";

export const GROUPINGS: { value: Grouping; label: string }[] = [
  { value: "none", label: "No grouping" },
  { value: "status", label: "Status" },
  { value: "statusType", label: "Status type" },
  { value: "assignee", label: "Assignee" },
  { value: "project", label: "Project" },
  { value: "priority", label: "Priority" },
  { value: "label", label: "Label" },
  { value: "cycle", label: "Cycle" },
];

export type Ordering =
  "manual" | "status" | "priority" | "title" | "updated" | "created" | "dueDate" | "estimate";

export const ORDERINGS: { value: Ordering; label: string }[] = [
  { value: "manual", label: "Manual" },
  { value: "status", label: "Status" },
  { value: "priority", label: "Priority" },
  { value: "title", label: "Title" },
  { value: "updated", label: "Last updated" },
  { value: "created", label: "Created" },
  { value: "dueDate", label: "Due date" },
  { value: "estimate", label: "Estimate" },
];

export type CompletedWindow = "all" | "day" | "week" | "month" | "none";

export const COMPLETED_WINDOWS: { value: CompletedWindow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "day", label: "Past day" },
  { value: "week", label: "Past week" },
  { value: "month", label: "Past month" },
  { value: "none", label: "None" },
];

export type DisplayProperty =
  | "id"
  | "status"
  | "assignee"
  | "creator"
  | "priority"
  | "project"
  | "dueDate"
  | "sla"
  | "milestone"
  | "cycle"
  | "labels"
  | "estimate"
  | "created"
  | "updated";

export const DISPLAY_PROPERTIES: { value: DisplayProperty; label: string }[] = [
  { value: "id", label: "ID" },
  { value: "status", label: "Status" },
  { value: "assignee", label: "Assignee" },
  { value: "creator", label: "Creator" },
  { value: "priority", label: "Priority" },
  { value: "project", label: "Project" },
  { value: "dueDate", label: "Due date" },
  { value: "sla", label: "SLA" },
  { value: "milestone", label: "Milestone" },
  { value: "cycle", label: "Cycle" },
  { value: "labels", label: "Labels" },
  { value: "estimate", label: "Estimate" },
  { value: "created", label: "Created" },
  { value: "updated", label: "Updated" },
];

export type IssueDisplay = {
  grouping: Grouping;
  subGrouping: Grouping;
  /** Groups in the opposite order (Urgent last, Done first…). */
  groupsReversed: boolean;
  ordering: Ordering;
  orderReversed: boolean;
  /** Within a group, finished issues sort by when they finished, newest first. */
  completedByRecency: boolean;
  completed: CompletedWindow;
  showSubIssues: boolean;
  showEmptyGroups: boolean;
  properties: DisplayProperty[];
  /** Board columns hidden from view, by group key ("status:<id>"), so each grouping keeps its own. */
  hiddenColumns: string[];
};

export const DEFAULT_DISPLAY: IssueDisplay = {
  grouping: "status",
  subGrouping: "none",
  groupsReversed: false,
  ordering: "priority",
  orderReversed: false,
  completedByRecency: false,
  completed: "all",
  showSubIssues: true,
  showEmptyGroups: false,
  properties: [
    "id",
    "status",
    "assignee",
    "priority",
    "project",
    "dueDate",
    "sla",
    "labels",
    "created",
  ],
  hiddenColumns: [],
};

const pick = <T extends string>(v: unknown, allowed: readonly { value: T }[], fallback: T): T =>
  allowed.some((a) => a.value === v) ? (v as T) : fallback;

/** Display options from storage; anything unknown (an older version, hand edits) falls back. */
export function parseDisplay(raw: unknown): IssueDisplay {
  if (!raw || typeof raw !== "object") return DEFAULT_DISPLAY;
  const r = raw as Record<string, unknown>;
  const bool = (k: keyof IssueDisplay) =>
    typeof r[k] === "boolean" ? (r[k] as boolean) : (DEFAULT_DISPLAY[k] as boolean);
  const properties = Array.isArray(r.properties)
    ? r.properties.filter((p): p is DisplayProperty =>
        DISPLAY_PROPERTIES.some((d) => d.value === p),
      )
    : DEFAULT_DISPLAY.properties;
  return {
    grouping: pick(r.grouping, GROUPINGS, DEFAULT_DISPLAY.grouping),
    subGrouping: pick(r.subGrouping, GROUPINGS, DEFAULT_DISPLAY.subGrouping),
    groupsReversed: bool("groupsReversed"),
    ordering: pick(r.ordering, ORDERINGS, DEFAULT_DISPLAY.ordering),
    orderReversed: bool("orderReversed"),
    completedByRecency: bool("completedByRecency"),
    completed: pick(r.completed, COMPLETED_WINDOWS, DEFAULT_DISPLAY.completed),
    showSubIssues: bool("showSubIssues"),
    showEmptyGroups: bool("showEmptyGroups"),
    properties,
    hiddenColumns: Array.isArray(r.hiddenColumns)
      ? r.hiddenColumns.filter((k): k is string => typeof k === "string")
      : [],
  };
}

const TYPE_ORDER: WorkflowStateType[] = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
];

export const STATE_TYPE_LABELS: Record<WorkflowStateType, string> = {
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In Progress",
  completed: "Done",
  canceled: "Canceled",
};

const DAY = 24 * 60 * 60 * 1000;
const WINDOW_MS: Record<CompletedWindow, number> = {
  all: Number.POSITIVE_INFINITY,
  day: DAY,
  week: 7 * DAY,
  month: 30 * DAY,
  none: 0,
};

const finishedAt = (i: SyncedIssue) => i.completedAt ?? i.canceledAt;

/** Drops finished issues older than the window, and sub-issues when they're hidden. */
export function applyDisplayFilters(
  issues: SyncedIssue[],
  d: Pick<IssueDisplay, "completed" | "showSubIssues">,
  now = Date.now(),
): SyncedIssue[] {
  const window = WINDOW_MS[d.completed];
  return issues.filter((i) => {
    if (!d.showSubIssues && i.parentId) return false;
    const done = finishedAt(i);
    return !done || now - Date.parse(done) <= window;
  });
}

/** Priority puts "No priority" (0) last, like Linear. */
const rank = (p: number) => (p === 0 ? 5 : p);

export function sortIssues(
  issues: SyncedIssue[],
  d: Pick<IssueDisplay, "ordering" | "orderReversed" | "completedByRecency">,
  states: Map<string, SyncedWorkflowState> = new Map(),
): SyncedIssue[] {
  const stateRank = (i: SyncedIssue) => {
    const s = states.get(i.stateId);
    return s ? TYPE_ORDER.indexOf(s.type) * 1000 + s.position : 9999;
  };
  const base: (a: SyncedIssue, b: SyncedIssue) => number = {
    manual: (a: SyncedIssue, b: SyncedIssue) => a.sortOrder - b.sortOrder,
    status: (a: SyncedIssue, b: SyncedIssue) => stateRank(a) - stateRank(b),
    priority: (a: SyncedIssue, b: SyncedIssue) => rank(a.priority) - rank(b.priority),
    title: (a: SyncedIssue, b: SyncedIssue) => a.title.localeCompare(b.title),
    updated: (a: SyncedIssue, b: SyncedIssue) => b.updatedAt.localeCompare(a.updatedAt),
    created: (a: SyncedIssue, b: SyncedIssue) => b.createdAt.localeCompare(a.createdAt),
    // No due date sorts last either way round.
    dueDate: (a: SyncedIssue, b: SyncedIssue) =>
      a.dueDate && b.dueDate
        ? a.dueDate.localeCompare(b.dueDate)
        : a.dueDate
          ? -1
          : b.dueDate
            ? 1
            : 0,
    estimate: (a: SyncedIssue, b: SyncedIssue) => (b.estimate ?? -1) - (a.estimate ?? -1),
  }[d.ordering];
  const dir = d.orderReversed ? -1 : 1;
  return [...issues].sort((a, b) => {
    if (d.completedByRecency) {
      const fa = finishedAt(a);
      const fb = finishedAt(b);
      if (fa && fb) return fb.localeCompare(fa);
    }
    // Newest first breaks ties, so equal keys keep a steady order.
    return dir * base(a, b) || b.number - a.number;
  });
}

export type GroupContext = {
  states: Map<string, SyncedWorkflowState>;
  /** The team's states in column order; status groups follow it. Absent across teams. */
  teamStates?: SyncedWorkflowState[];
  users: Map<string, SyncedUser>;
  projects: Map<string, SyncedProject>;
  cycles: Map<string, SyncedCycle>;
  labelsByIssue: Map<string, SyncedLabel[]>;
};

/** One group: `value` is what dropping an issue into it sets (null = "No …"). */
export type IssueGroup = {
  key: string;
  field: Grouping;
  value: string | number | null;
  label: string;
  issues: SyncedIssue[];
};

type Bucket = { value: string | number | null; label: string; sort: number | string };

function bucketsOf(issue: SyncedIssue, g: Grouping, ctx: GroupContext): Bucket[] {
  switch (g) {
    case "none":
      return [{ value: null, label: "All issues", sort: 0 }];
    case "status": {
      const s = ctx.states.get(issue.stateId);
      return [
        {
          value: issue.stateId,
          label: s?.name ?? "Unknown",
          sort: s ? TYPE_ORDER.indexOf(s.type) * 1000 + s.position : 9999,
        },
      ];
    }
    case "statusType": {
      const t = ctx.states.get(issue.stateId)?.type ?? "backlog";
      return [{ value: t, label: STATE_TYPE_LABELS[t], sort: TYPE_ORDER.indexOf(t) }];
    }
    case "assignee": {
      const u = issue.assigneeId ? ctx.users.get(issue.assigneeId) : undefined;
      return [
        u
          ? { value: u.id, label: u.name, sort: u.name.toLowerCase() }
          : { value: null, label: "No assignee", sort: "\uffff" },
      ];
    }
    case "project": {
      const p = issue.projectId ? ctx.projects.get(issue.projectId) : undefined;
      return [
        p
          ? { value: p.id, label: p.name, sort: p.name.toLowerCase() }
          : { value: null, label: "No project", sort: "\uffff" },
      ];
    }
    case "priority":
      return [
        {
          value: issue.priority,
          label: PRIORITIES[issue.priority]?.label ?? "No priority",
          sort: rank(issue.priority),
        },
      ];
    case "label": {
      const labels = ctx.labelsByIssue.get(issue.id) ?? [];
      if (labels.length === 0) return [{ value: null, label: "No label", sort: "\uffff" }];
      return labels.map((l) => ({ value: l.id, label: l.name, sort: l.name.toLowerCase() }));
    }
    case "cycle": {
      const c = issue.cycleId ? ctx.cycles.get(issue.cycleId) : undefined;
      return [
        c
          ? { value: c.id, label: c.name ?? `Cycle ${c.number}`, sort: c.startsOn }
          : { value: null, label: "No cycle", sort: "\uffff" },
      ];
    }
  }
}

/** Every group a grouping has even with no issues in it (shown with "Show empty groups"). */
function allBuckets(g: Grouping, ctx: GroupContext): Bucket[] {
  switch (g) {
    case "status":
      return (ctx.teamStates ?? []).map((s) => ({
        value: s.id,
        label: s.name,
        sort: TYPE_ORDER.indexOf(s.type) * 1000 + s.position,
      }));
    case "statusType":
      return TYPE_ORDER.filter((t) => t !== "triage").map((t) => ({
        value: t,
        label: STATE_TYPE_LABELS[t],
        sort: TYPE_ORDER.indexOf(t),
      }));
    case "priority":
      return PRIORITIES.map((p) => ({ value: p.value, label: p.label, sort: rank(p.value) }));
    default:
      return [];
  }
}

const cmp = (a: number | string, b: number | string) =>
  typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));

/**
 * Issues split into groups, keeping each group in the order the issues came in (already
 * sorted). An issue with several labels sits in each label's group, as in Linear.
 */
export function groupIssues(
  issues: SyncedIssue[],
  grouping: Grouping,
  ctx: GroupContext,
  opts: { showEmpty?: boolean; reversed?: boolean } = {},
): IssueGroup[] {
  const groups = new Map<string, IssueGroup & { sort: number | string }>();
  const add = (b: Bucket) => {
    const key = `${grouping}:${b.value ?? "none"}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, field: grouping, value: b.value, label: b.label, issues: [], sort: b.sort };
      groups.set(key, group);
    }
    return group;
  };
  if (opts.showEmpty) for (const b of allBuckets(grouping, ctx)) add(b);
  for (const issue of issues)
    for (const b of bucketsOf(issue, grouping, ctx)) add(b).issues.push(issue);
  const list = [...groups.values()].sort((a, b) => cmp(a.sort, b.sort));
  if (opts.reversed) list.reverse();
  return list.map(({ sort: _sort, ...g }) => g);
}

/** The issue fields a drop into a group sets, or null when the grouping can't be set by drag. */
export function patchForGroup(
  group: Pick<IssueGroup, "field" | "value">,
): Partial<
  Pick<SyncedIssue, "stateId" | "assigneeId" | "projectId" | "priority" | "cycleId">
> | null {
  switch (group.field) {
    case "status":
      return typeof group.value === "string" ? { stateId: group.value } : null;
    case "assignee":
      return { assigneeId: (group.value as string | null) ?? null };
    case "project":
      return { projectId: (group.value as string | null) ?? null };
    case "priority":
      return { priority: group.value as SyncedIssue["priority"] };
    case "cycle":
      return { cycleId: (group.value as string | null) ?? null };
    default:
      return null;
  }
}
