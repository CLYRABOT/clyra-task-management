import type { SyncedIssue, SyncedLabel, SyncedWorkflowState } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import {
  applyDisplayFilters,
  DEFAULT_DISPLAY,
  type GroupContext,
  groupIssues,
  parseDisplay,
  patchForGroup,
  sortIssues,
} from "../../lib/display.ts";

let n = 0;
function issue(over: Partial<SyncedIssue> = {}): SyncedIssue {
  n += 1;
  return {
    id: `i${n}`,
    workspaceId: "w",
    teamId: "t",
    number: n,
    title: `Issue ${n}`,
    description: null,
    stateId: "todo",
    assigneeId: null,
    creatorId: null,
    priority: 0,
    estimate: null,
    parentId: null,
    dueDate: null,
    projectId: null,
    milestoneId: null,
    cycleId: null,
    sortOrder: n,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    slaStartedAt: null,
    slaBreachesAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

const state = (id: string, type: SyncedWorkflowState["type"], position: number) =>
  ({ id, name: id, type, position, teamId: "t", color: "#999" }) as SyncedWorkflowState;
const states = [
  state("backlog", "backlog", 0),
  state("todo", "unstarted", 0),
  state("done", "completed", 0),
];

const ctx = (over: Partial<GroupContext> = {}): GroupContext => ({
  states: new Map(states.map((s) => [s.id, s])),
  teamStates: states,
  users: new Map(),
  projects: new Map(),
  cycles: new Map(),
  labelsByIssue: new Map(),
  ...over,
});

describe("applyDisplayFilters", () => {
  const now = Date.parse("2026-12-25T12:00:00.000Z");
  const open = issue();
  const doneToday = issue({ completedAt: "2026-12-25T08:00:00.000Z" });
  const doneLastWeek = issue({ canceledAt: "2026-12-20T08:00:00.000Z" });
  const sub = issue({ parentId: open.id });
  const all = [open, doneToday, doneLastWeek, sub];

  it("keeps finished issues inside the window only", () => {
    expect(applyDisplayFilters(all, { completed: "all", showSubIssues: true }, now)).toHaveLength(
      4,
    );
    expect(applyDisplayFilters(all, { completed: "day", showSubIssues: true }, now)).toEqual([
      open,
      doneToday,
      sub,
    ]);
    expect(applyDisplayFilters(all, { completed: "none", showSubIssues: true }, now)).toEqual([
      open,
      sub,
    ]);
  });

  it("hides sub-issues when asked", () => {
    expect(applyDisplayFilters(all, { completed: "all", showSubIssues: false }, now)).not.toContain(
      sub,
    );
  });
});

describe("sortIssues", () => {
  const order = { orderReversed: false, completedByRecency: false };

  it("puts no priority last and reverses on request", () => {
    const none = issue({ priority: 0 });
    const urgent = issue({ priority: 1 });
    const low = issue({ priority: 4 });
    expect(sortIssues([none, low, urgent], { ...order, ordering: "priority" })).toEqual([
      urgent,
      low,
      none,
    ]);
    expect(
      sortIssues([none, low, urgent], { ...order, ordering: "priority", orderReversed: true }),
    ).toEqual([none, low, urgent]);
  });

  it("sorts by due date with undated issues last", () => {
    const late = issue({ dueDate: "2027-02-01" });
    const soon = issue({ dueDate: "2027-01-01" });
    const undated = issue();
    expect(sortIssues([undated, late, soon], { ...order, ordering: "dueDate" })).toEqual([
      soon,
      late,
      undated,
    ]);
  });

  it("orders finished issues by recency when asked", () => {
    const older = issue({ priority: 1, completedAt: "2026-12-01T00:00:00.000Z" });
    const newer = issue({ priority: 4, completedAt: "2026-12-10T00:00:00.000Z" });
    expect(
      sortIssues([older, newer], { ...order, ordering: "priority", completedByRecency: true }),
    ).toEqual([newer, older]);
  });
});

describe("groupIssues", () => {
  it("groups by status in workflow order, with empty groups on request", () => {
    const a = issue({ stateId: "done" });
    const b = issue({ stateId: "todo" });
    expect(groupIssues([a, b], "status", ctx()).map((g) => g.label)).toEqual(["todo", "done"]);
    expect(groupIssues([a, b], "status", ctx(), { showEmpty: true }).map((g) => g.label)).toEqual([
      "backlog",
      "todo",
      "done",
    ]);
    expect(groupIssues([a, b], "status", ctx(), { reversed: true }).map((g) => g.label)).toEqual([
      "done",
      "todo",
    ]);
  });

  it("puts an issue in each of its label groups and unlabelled ones last", () => {
    const bug = { id: "l1", name: "Bug" } as SyncedLabel;
    const ui = { id: "l2", name: "UI" } as SyncedLabel;
    const both = issue();
    const none = issue();
    const groups = groupIssues(
      [both, none],
      "label",
      ctx({ labelsByIssue: new Map([[both.id, [ui, bug]]]) }),
    );
    expect(groups.map((g) => [g.label, g.issues.length])).toEqual([
      ["Bug", 1],
      ["UI", 1],
      ["No label", 1],
    ]);
  });

  it("orders priority groups like the sort, no priority last", () => {
    const groups = groupIssues([issue({ priority: 0 }), issue({ priority: 2 })], "priority", ctx());
    expect(groups.map((g) => g.label)).toEqual(["High", "No priority"]);
  });
});

describe("patchForGroup", () => {
  it("maps a drop to the field it sets, and refuses label groups", () => {
    expect(patchForGroup({ field: "status", value: "done" })).toEqual({ stateId: "done" });
    expect(patchForGroup({ field: "assignee", value: null })).toEqual({ assigneeId: null });
    expect(patchForGroup({ field: "priority", value: 2 })).toEqual({ priority: 2 });
    expect(patchForGroup({ field: "label", value: "l1" })).toBeNull();
  });
});

describe("parseDisplay", () => {
  it("falls back field by field", () => {
    expect(parseDisplay(null)).toEqual(DEFAULT_DISPLAY);
    const d = parseDisplay({ grouping: "assignee", ordering: "nope", properties: ["id", "x"] });
    expect(d.grouping).toBe("assignee");
    expect(d.ordering).toBe(DEFAULT_DISPLAY.ordering);
    expect(d.properties).toEqual(["id"]);
    expect(d.hiddenColumns).toEqual([]);
    expect(parseDisplay({ hiddenColumns: ["status:a", 3] }).hiddenColumns).toEqual(["status:a"]);
  });
});
