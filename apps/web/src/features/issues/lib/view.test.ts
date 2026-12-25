import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS, filtersToViewFilter } from "./view.ts";

describe("filtersToViewFilter", () => {
  it("turns the toolbar's filters into view filter conditions", () => {
    expect(filtersToViewFilter(EMPTY_FILTERS).children).toEqual([]);
    expect(
      filtersToViewFilter({
        ...EMPTY_FILTERS,
        assigneeIds: ["none", "u1"],
        priorities: [1, 2],
        projectIds: ["none"],
      }),
    ).toEqual({
      kind: "group",
      combinator: "and",
      children: [
        { kind: "set", field: "assignee", op: "is", values: ["none", "u1"] },
        { kind: "set", field: "priority", op: "is", values: ["1", "2"] },
        { kind: "set", field: "project", op: "is", values: ["none"] },
      ],
    });
  });
});
