import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  filtersToViewFilter,
  myIssuesViewFilter,
  teamPageViewFilter,
} from "../../lib/view.ts";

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

describe("teamPageViewFilter", () => {
  it("adds the team and the tab's state types before the toolbar filters", () => {
    const f = teamPageViewFilter("t1", "backlog", { ...EMPTY_FILTERS, priorities: [1] });
    expect(f.children).toEqual([
      { kind: "set", field: "team", op: "is", values: ["t1"] },
      { kind: "set", field: "statusType", op: "is", values: ["backlog"] },
      { kind: "set", field: "priority", op: "is", values: ["1"] },
    ]);
    expect(myIssuesViewFilter("created").children[0]).toMatchObject({ field: "creator" });
  });
});
