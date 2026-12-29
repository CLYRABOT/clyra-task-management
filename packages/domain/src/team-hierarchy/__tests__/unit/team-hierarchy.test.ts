import { describe, expect, it } from "vitest";
import { teamAncestors, teamDescendants, teamParentProblem } from "../../team-hierarchy.ts";

const teams = [
  { id: "a", parentId: null },
  { id: "b", parentId: "a" },
  { id: "c", parentId: "b" },
  { id: "d", parentId: null },
];

describe("team hierarchy", () => {
  it("walks ancestors and descendants", () => {
    expect(teamAncestors(teams, "c")).toEqual(["b", "a"]);
    expect(teamDescendants(teams, "a")).toEqual(["b", "c"]);
    expect(teamDescendants(teams, "d")).toEqual([]);
  });

  it("refuses self, loops, a missing parent and nesting past the cap", () => {
    expect(teamParentProblem(teams, "a", "a", 5)).toMatch(/own parent/);
    expect(teamParentProblem(teams, "a", "c", 5)).toMatch(/own sub-teams/);
    expect(teamParentProblem(teams, "a", "zz", 5)).toMatch(/not found/);
    // Community: one level, so a sub-team can't take children and a parent can't go under another.
    expect(teamParentProblem(teams, "new", "d", 1)).toBeNull();
    expect(teamParentProblem(teams, "new", "b", 1)).toMatch(/can't have sub-teams/);
    expect(teamParentProblem(teams, "b", "d", 1)).toMatch(/can't have sub-teams/);
    expect(teamParentProblem(teams, "c", "d", 1)).toBeNull();
    expect(teamParentProblem(teams, "a", "d", 3)).toBeNull();
    expect(teamParentProblem(teams, "a", "d", 2)).toMatch(/at most 2/);
    expect(teamParentProblem(teams, "a", null, 1)).toBeNull();
  });
});
