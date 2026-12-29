import { describe, expect, it } from "vitest";
import {
  addCondition,
  barConditions,
  EMPTY_VIEW_FILTER,
  freezeMe,
  type IssueViewFilter,
  pruneViewFilter,
  selectedValues,
  toggleSetValue,
} from "../../index.ts";

const noFilter = EMPTY_VIEW_FILTER as IssueViewFilter;
const all = (...children: IssueViewFilter["children"]): IssueViewFilter => ({
  kind: "group",
  combinator: "and",
  children,
});

describe("Editing a view's filter bar", () => {
  it("adds each label picked in the menu to the same condition", () => {
    const f = toggleSetValue(toggleSetValue(noFilter, "label", "bug"), "label", "ui");
    expect(selectedValues(f, "label")).toEqual(["bug", "ui"]);
  });

  it("removes the condition once its last value is unpicked", () => {
    // Given bug and ui picked
    let f = toggleSetValue(toggleSetValue(noFilter, "label", "bug"), "label", "ui");
    // When both are unpicked
    f = toggleSetValue(toggleSetValue(f, "label", "bug"), "label", "ui");
    expect(f.children).toEqual([]);
  });

  it("shows an added condition in the bar", () => {
    const f = addCondition(noFilter, { kind: "set", field: "assignee", op: "is", values: ["me"] });
    expect(barConditions(f)).toHaveLength(1);
  });

  it("replaces 'me' with the person's id when a view is saved for others", () => {
    const mine = addCondition(noFilter, {
      kind: "set",
      field: "assignee",
      op: "is",
      values: ["me"],
    });
    expect(freezeMe(mine, "ada")).toMatchObject({ children: [{ values: ["ada"] }] });
  });

  it("drops conditions left without a value or with only blank text", () => {
    const pruned = pruneViewFilter(
      all(
        { kind: "set", field: "label", op: "is", values: [] },
        { kind: "text", op: "contains", value: " " },
      ),
    );
    expect(pruned.children).toEqual([]);
  });
});
