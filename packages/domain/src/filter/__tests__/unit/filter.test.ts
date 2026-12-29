import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEAM_VIEWS,
  evaluateFilter,
  type FilterFacts,
  filterSchema,
  MAX_FILTER_VALUES,
  stateTypesOf,
} from "../../filter.ts";

const issue = (over: Partial<FilterFacts> = {}): FilterFacts => ({
  stateType: "started",
  stateId: "s1",
  assigneeId: null,
  priority: 0,
  labelIds: [],
  ...over,
});

describe("filter AST", () => {
  it("default team pages match by status type and never match archived issues", () => {
    const { all, active, backlog } = DEFAULT_TEAM_VIEWS;
    expect(evaluateFilter(all.filter, issue({ stateType: "completed" }))).toBe(true);
    expect(evaluateFilter(all.filter, issue({ archived: true }))).toBe(false);
    expect(evaluateFilter(active.filter, issue({ stateType: "unstarted" }))).toBe(true);
    expect(evaluateFilter(active.filter, issue({ stateType: "backlog" }))).toBe(false);
    // Any backlog-type status counts, e.g. an "Icebox" next to "Backlog".
    expect(evaluateFilter(backlog.filter, issue({ stateType: "backlog", stateId: "icebox" }))).toBe(
      true,
    );
    expect(stateTypesOf(active.filter)).toEqual(["unstarted", "started"]);
    expect(stateTypesOf(all.filter)).toBeUndefined();
  });

  it("evaluates and/or, nin, unassigned and labels", () => {
    const f = {
      or: [
        { field: "assignee.id", op: "in", value: [null] },
        {
          and: [
            { field: "label.id", op: "in", value: ["bug"] },
            { field: "priority", op: "nin", value: [0] },
          ],
        },
      ],
    } as const;
    const parsed = filterSchema.parse(
      JSON.parse(JSON.stringify(f).replaceAll("bug", "0190a000-0000-7000-8000-000000000001")),
    );
    const bug = "0190a000-0000-7000-8000-000000000001";
    expect(evaluateFilter(parsed, issue())).toBe(true);
    expect(evaluateFilter(parsed, issue({ assigneeId: "u", labelIds: [bug], priority: 1 }))).toBe(
      true,
    );
    expect(evaluateFilter(parsed, issue({ assigneeId: "u", labelIds: [bug], priority: 0 }))).toBe(
      false,
    );
    expect(evaluateFilter(parsed, issue({ assigneeId: "u" }))).toBe(false);
  });

  it("rejects unknown fields and bad values", () => {
    expect(filterSchema.safeParse({ field: "title", op: "in", value: ["x"] }).success).toBe(false);
    expect(filterSchema.safeParse({ field: "state.type", op: "in", value: ["done"] }).success).toBe(
      false,
    );
  });
});

describe("filter size limits", () => {
  it("caps the values one condition may list", () => {
    const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());
    expect(
      filterSchema.safeParse({ field: "label.id", op: "in", value: ids(MAX_FILTER_VALUES) })
        .success,
    ).toBe(true);
    expect(
      filterSchema.safeParse({ field: "label.id", op: "in", value: ids(MAX_FILTER_VALUES + 1) })
        .success,
    ).toBe(false);
    const many = Array.from({ length: MAX_FILTER_VALUES + 1 }, () => 1);
    expect(filterSchema.safeParse({ field: "priority", op: "in", value: many }).success).toBe(
      false,
    );
  });
});
