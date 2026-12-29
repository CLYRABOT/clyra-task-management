import { describe, expect, it } from "vitest";
import { countBy } from "../../model/counts.ts";

describe("countBy", () => {
  it("counts each value, puts none last and drops unknown values", () => {
    const items = [["a"], ["a", "b"], [], ["ghost"]];
    const names: Record<string, string> = { a: "Alpha", b: "Beta" };
    expect(
      countBy(
        items,
        (i) => i,
        (v) => names[v],
        "Nobody",
      ),
    ).toEqual([
      { value: "a", label: "Alpha", count: 2 },
      { value: "b", label: "Beta", count: 1 },
      { value: "none", label: "Nobody", count: 1 },
    ]);
  });
});
