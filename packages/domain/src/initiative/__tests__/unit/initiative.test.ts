import { describe, expect, it } from "vitest";
import {
  createInitiativeSchema,
  initiativeDescendants,
  initiativeGraph,
  initiativeProjectIds,
  initiativeUpdateEditSchema,
  MAX_INITIATIVE_DEPTH,
  nestingProblem,
  updateInitiativeSchema,
} from "../../initiative.ts";

describe("initiative schemas", () => {
  const id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

  it("defaults labels to none and accepts label ids on update", () => {
    expect(createInitiativeSchema.parse({ id, name: "Grow" }).labelIds).toEqual([]);
    expect(updateInitiativeSchema.parse({ labelIds: [id] })).toEqual({ labelIds: [id] });
    expect(updateInitiativeSchema.safeParse({ labelIds: ["nope"] }).success).toBe(false);
  });

  it("needs a health or a body to edit an update", () => {
    expect(initiativeUpdateEditSchema.safeParse({}).success).toBe(false);
    expect(initiativeUpdateEditSchema.safeParse({ health: "at_risk" }).success).toBe(true);
    expect(initiativeUpdateEditSchema.safeParse({ health: "great" }).success).toBe(false);
  });
});

const edge = (initiativeId: string, parentId: string) => ({ initiativeId, parentId });

describe("initiative nesting", () => {
  // a → b → c, and d under both a and b (several parents).
  const graph = initiativeGraph([edge("b", "a"), edge("c", "b"), edge("d", "a"), edge("d", "b")]);

  it("collects descendants once across several parents", () => {
    expect([...initiativeDescendants(graph, "a")].sort()).toEqual(["b", "c", "d"]);
    expect([...initiativeDescendants(graph, "c")]).toEqual([]);
  });

  it("refuses self, duplicates and loops; allows a second parent", () => {
    expect(nestingProblem(graph, "a", "a")).toMatch(/its own/);
    expect(nestingProblem(graph, "b", "a")).toMatch(/already/);
    expect(nestingProblem(graph, "a", "c")).toMatch(/inside itself/);
    expect(nestingProblem(graph, "a", "d")).toMatch(/inside itself/);
    expect(nestingProblem(graph, "c", "d")).toBeNull();
  });

  it("limits chains to the maximum depth, counting both sides of the new link", () => {
    const chain = Array.from({ length: MAX_INITIATIVE_DEPTH }, (_, i) => `n${i}`);
    const g = initiativeGraph(chain.slice(1).map((id, i) => edge(id, chain[i] as string)));
    // n0 … n4 is already 5 levels: nothing more fits below n4.
    expect(nestingProblem(g, "x", "n4")).toMatch(/at most/);
    expect(nestingProblem(g, "x", "n3")).toBeNull();
    // A two-level subtree (y → z) fits under n2 (3 + 2 = 5) but not under n3.
    const g2 = initiativeGraph([
      ...chain.slice(1).map((id, i) => edge(id, chain[i] as string)),
      edge("z", "y"),
    ]);
    expect(nestingProblem(g2, "y", "n2")).toBeNull();
    expect(nestingProblem(g2, "y", "n3")).toMatch(/at most/);
  });

  it("rolls up projects from sub-initiatives, each once", () => {
    const links = [
      { initiativeId: "a", projectId: "p1" },
      { initiativeId: "c", projectId: "p2" },
      { initiativeId: "d", projectId: "p2" },
      { initiativeId: "d", projectId: "p3" },
    ];
    expect([...initiativeProjectIds(graph, links, "a")].sort()).toEqual(["p1", "p2", "p3"]);
    expect([...initiativeProjectIds(graph, links, "a", true)]).toEqual(["p1"]);
    expect([...initiativeProjectIds(graph, links, "b")].sort()).toEqual(["p2", "p3"]);
  });
});
