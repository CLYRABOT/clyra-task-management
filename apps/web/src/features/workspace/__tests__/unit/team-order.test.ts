import { describe, expect, it } from "vitest";
import { moveTeam, orderTeams } from "../../lib/team-order.ts";

const t = (id: string) => ({ id });

describe("team order", () => {
  it("puts placed teams first in their order, the rest after in the given order", () => {
    expect(orderTeams([t("a"), t("b"), t("c"), t("d")], ["c", "a"]).map((x) => x.id)).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("moves a team before another, or to the end", () => {
    expect(moveTeam(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveTeam(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(moveTeam(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
  });
});
