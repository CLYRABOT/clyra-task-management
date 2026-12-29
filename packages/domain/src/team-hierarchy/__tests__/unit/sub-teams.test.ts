import { describe, expect, it } from "vitest";
import { teamAncestors, teamDescendants, teamParentProblem } from "../../index.ts";

// a → b → c, and d on its own.
const teams = [
  { id: "a", parentId: null },
  { id: "b", parentId: "a" },
  { id: "c", parentId: "b" },
  { id: "d", parentId: null },
];
/** Community edition: one level of sub-teams. */
const ONE_LEVEL = 1;

describe("Team tree", () => {
  it("lists a sub-team's parents, nearest first", () => {
    expect(teamAncestors(teams, "c")).toEqual(["b", "a"]);
  });

  it("lists every team below a team", () => {
    expect(teamDescendants(teams, "a")).toEqual(["b", "c"]);
  });

  it("lists nothing below a team without sub-teams", () => {
    expect(teamDescendants(teams, "d")).toEqual([]);
  });
});

describe("Choosing a parent team", () => {
  it("refuses making a team its own parent", () => {
    expect(teamParentProblem(teams, "a", "a", 5)).toMatch(/own parent/);
  });

  it("refuses putting a team under one of its own sub-teams", () => {
    expect(teamParentProblem(teams, "a", "c", 5)).toMatch(/own sub-teams/);
  });

  it("refuses a parent team that doesn't exist", () => {
    expect(teamParentProblem(teams, "a", "zz", 5)).toMatch(/not found/);
  });

  it("always allows a team to have no parent", () => {
    expect(teamParentProblem(teams, "a", null, ONE_LEVEL)).toBeNull();
  });
});

describe("Sub-team depth with one level (community)", () => {
  it("allows a new sub-team under a top-level team", () => {
    expect(teamParentProblem(teams, "new", "d", ONE_LEVEL)).toBeNull();
  });

  it("allows moving a sub-team without children under another top-level team", () => {
    expect(teamParentProblem(teams, "c", "d", ONE_LEVEL)).toBeNull();
  });

  it("refuses a sub-team under a sub-team", () => {
    expect(teamParentProblem(teams, "new", "b", ONE_LEVEL)).toMatch(/can't have sub-teams/);
  });

  it("refuses putting a team that has sub-teams under another team", () => {
    expect(teamParentProblem(teams, "b", "d", ONE_LEVEL)).toMatch(/can't have sub-teams/);
  });
});

describe("Sub-team depth with several levels", () => {
  it("allows moving a two-level tree under a team when three levels are allowed", () => {
    expect(teamParentProblem(teams, "a", "d", 3)).toBeNull();
  });

  it("refuses it when only two levels are allowed, naming the limit", () => {
    expect(teamParentProblem(teams, "a", "d", 2)).toMatch(/at most 2/);
  });
});
