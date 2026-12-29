import { describe, expect, it } from "vitest";
import {
  initiativeDescendants,
  initiativeGraph,
  initiativeProjectIds,
  MAX_INITIATIVE_DEPTH,
  nestingProblem,
} from "../../index.ts";

/** `child` sits under `parent`. */
const under = (child: string, parent: string) => ({ initiativeId: child, parentId: parent });

// a → b → c, and d under both a and b (an initiative may have several parents).
const tree = initiativeGraph([under("b", "a"), under("c", "b"), under("d", "a"), under("d", "b")]);

/** n0 → n1 → n2 → n3 → n4: a chain as deep as initiatives may go. */
const chain = Array.from({ length: MAX_INITIATIVE_DEPTH }, (_, i) => `n${i}`);
const chainLinks = chain.slice(1).map((id, i) => under(id, chain[i] as string));

describe("Sub-initiatives", () => {
  it("lists every initiative below one, once each, even with several parents", () => {
    expect([...initiativeDescendants(tree, "a")].sort()).toEqual(["b", "c", "d"]);
  });

  it("lists nothing below an initiative without sub-initiatives", () => {
    expect([...initiativeDescendants(tree, "c")]).toEqual([]);
  });
});

describe("Nesting an initiative under another", () => {
  it("refuses putting an initiative under itself", () => {
    expect(nestingProblem(tree, "a", "a")).toMatch(/its own/);
  });

  it("refuses a link that already exists", () => {
    expect(nestingProblem(tree, "b", "a")).toMatch(/already/);
  });

  it("refuses putting an initiative under one of its sub-initiatives", () => {
    expect(nestingProblem(tree, "a", "c")).toMatch(/inside itself/);
  });

  it("refuses a loop through an initiative with several parents", () => {
    expect(nestingProblem(tree, "a", "d")).toMatch(/inside itself/);
  });

  it("allows giving an initiative a second parent", () => {
    expect(nestingProblem(tree, "c", "d")).toBeNull();
  });
});

describe("Initiative depth limit", () => {
  it("allows five levels of initiatives", () => {
    expect(MAX_INITIATIVE_DEPTH).toBe(5);
  });

  it("refuses an initiative below the fifth level", () => {
    expect(nestingProblem(initiativeGraph(chainLinks), "x", "n4")).toMatch(/at most/);
  });

  it("allows an initiative at the fifth level", () => {
    expect(nestingProblem(initiativeGraph(chainLinks), "x", "n3")).toBeNull();
  });

  it("counts the levels of the subtree being moved, too", () => {
    // Given a two-level subtree y → z
    const g = initiativeGraph([...chainLinks, under("z", "y")]);
    // Then it fits under level 3 (3 + 2 = 5) but not under level 4
    expect(nestingProblem(g, "y", "n2")).toBeNull();
    expect(nestingProblem(g, "y", "n3")).toMatch(/at most/);
  });
});

describe("Projects of an initiative", () => {
  const links = [
    { initiativeId: "a", projectId: "p1" },
    { initiativeId: "c", projectId: "p2" },
    { initiativeId: "d", projectId: "p2" },
    { initiativeId: "d", projectId: "p3" },
  ];

  it("includes the projects of every sub-initiative, each once", () => {
    expect([...initiativeProjectIds(tree, links, "a")].sort()).toEqual(["p1", "p2", "p3"]);
  });

  it("can show only the initiative's own projects", () => {
    expect([...initiativeProjectIds(tree, links, "a", true)]).toEqual(["p1"]);
  });

  it("rolls up from the sub-initiatives of a middle initiative", () => {
    expect([...initiativeProjectIds(tree, links, "b")].sort()).toEqual(["p2", "p3"]);
  });
});
