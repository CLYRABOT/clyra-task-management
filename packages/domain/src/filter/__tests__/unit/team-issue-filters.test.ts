import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEAM_VIEWS,
  evaluateFilter,
  type FilterFacts,
  filterSchema,
  MAX_FILTER_VALUES,
  stateTypesOf,
} from "../../index.ts";

/** An unassigned, unlabelled, no-priority issue in a started status. */
const anIssue = (over: Partial<FilterFacts> = {}): FilterFacts => ({
  stateType: "started",
  stateId: "s1",
  assigneeId: null,
  priority: 0,
  labelIds: [],
  ...over,
});

const { all, active, backlog } = DEFAULT_TEAM_VIEWS;

describe("Team pages: All, Active and Backlog", () => {
  it("shows a completed issue under All issues", () => {
    expect(evaluateFilter(all.filter, anIssue({ stateType: "completed" }))).toBe(true);
  });

  it("hides archived issues from All issues", () => {
    expect(evaluateFilter(all.filter, anIssue({ archived: true }))).toBe(false);
  });

  it("shows a Todo issue under Active", () => {
    expect(evaluateFilter(active.filter, anIssue({ stateType: "unstarted" }))).toBe(true);
  });

  it("keeps backlog issues out of Active", () => {
    expect(evaluateFilter(active.filter, anIssue({ stateType: "backlog" }))).toBe(false);
  });

  it("counts any backlog-type status as Backlog, such as an Icebox next to Backlog", () => {
    const iced = anIssue({ stateType: "backlog", stateId: "icebox" });
    expect(evaluateFilter(backlog.filter, iced)).toBe(true);
  });

  it("tells the loader that Active needs only unstarted and started statuses", () => {
    expect(stateTypesOf(active.filter)).toEqual(["unstarted", "started"]);
  });

  it("tells the loader that All issues needs every status type", () => {
    expect(stateTypesOf(all.filter)).toBeUndefined();
  });
});

describe("Custom issue filters", () => {
  const bug = "0190a000-0000-7000-8000-000000000001";
  // "Unassigned, or a bug with some priority"
  const unassignedOrPrioritizedBug = filterSchema.parse({
    or: [
      { field: "assignee.id", op: "in", value: [null] },
      {
        and: [
          { field: "label.id", op: "in", value: [bug] },
          { field: "priority", op: "nin", value: [0] },
        ],
      },
    ],
  });
  const matches = (facts: FilterFacts) => evaluateFilter(unassignedOrPrioritizedBug, facts);

  it("matches an unassigned issue through the first branch of an or", () => {
    expect(matches(anIssue())).toBe(true);
  });

  it("matches an assigned issue when every part of the and branch holds", () => {
    expect(matches(anIssue({ assigneeId: "u", labelIds: [bug], priority: 1 }))).toBe(true);
  });

  it("excludes an issue whose priority is in the not-in list", () => {
    expect(matches(anIssue({ assigneeId: "u", labelIds: [bug], priority: 0 }))).toBe(false);
  });

  it("excludes an assigned issue without the label", () => {
    expect(matches(anIssue({ assigneeId: "u" }))).toBe(false);
  });

  it("refuses a field that can't be filtered on", () => {
    expect(filterSchema.safeParse({ field: "title", op: "in", value: ["x"] }).success).toBe(false);
  });

  it("refuses a status type that doesn't exist", () => {
    const done = { field: "state.type", op: "in", value: ["done"] };
    expect(filterSchema.safeParse(done).success).toBe(false);
  });
});

describe("Filter size limits", () => {
  const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());

  it("accepts a condition listing 100 values", () => {
    const labels = { field: "label.id", op: "in", value: ids(MAX_FILTER_VALUES) };
    expect(MAX_FILTER_VALUES).toBe(100);
    expect(filterSchema.safeParse(labels).success).toBe(true);
  });

  it("refuses a condition listing 101 ids", () => {
    const labels = { field: "label.id", op: "in", value: ids(101) };
    expect(filterSchema.safeParse(labels).success).toBe(false);
  });

  it("refuses a condition listing 101 numbers", () => {
    const priorities = { field: "priority", op: "in", value: Array(101).fill(1) };
    expect(filterSchema.safeParse(priorities).success).toBe(false);
  });
});
