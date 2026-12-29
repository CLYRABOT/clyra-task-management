import { EMPTY_VIEW_FILTER, type ViewFilterGroup } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import {
  combineFilters,
  decodeFilter,
  encodeFilter,
  toggleQuickFilter,
} from "../../model/temp-filter.ts";

describe("temporary filters", () => {
  const quick = toggleQuickFilter(EMPTY_VIEW_FILTER, "assignee", "ü-1");

  it("round-trips through the URL and ignores junk", () => {
    expect(decodeFilter("issue", encodeFilter(quick))).toEqual(quick);
    expect(encodeFilter(EMPTY_VIEW_FILTER)).toBeUndefined();
    expect(decodeFilter("issue", "%%%")).toEqual(EMPTY_VIEW_FILTER);
    // Project fields aren't issue fields.
    const health = toggleQuickFilter(EMPTY_VIEW_FILTER, "health", "at_risk");
    expect(decodeFilter("issue", encodeFilter(health))).toEqual(EMPTY_VIEW_FILTER);
  });

  it("toggles quick filters and combines with the view's filter", () => {
    expect(toggleQuickFilter(quick, "assignee", "ü-1").children).toEqual([]);
    const base: ViewFilterGroup = {
      kind: "group",
      combinator: "or",
      children: [{ kind: "set", field: "priority", op: "is", values: ["1"] }],
    };
    expect(combineFilters(base, quick)).toEqual({
      kind: "group",
      combinator: "and",
      children: [base, ...quick.children],
    });
    expect(combineFilters({ ...base, combinator: "and" }, quick).children).toHaveLength(2);
    expect(combineFilters(base, EMPTY_VIEW_FILTER)).toBe(base);
  });
});
