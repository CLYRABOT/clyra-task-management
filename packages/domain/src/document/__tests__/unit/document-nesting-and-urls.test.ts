import { describe, expect, it } from "vitest";
import { documentDepthProblem, documentSlug, documentSlugId } from "../../index.ts";

describe("Nesting documents", () => {
  it("allows a page under a level-4 page, making five levels", () => {
    expect(documentDepthProblem(4, 0)).toBeNull();
  });

  it("refuses a page under a level-5 page", () => {
    expect(documentDepthProblem(5, 0)).toMatch(/at most 5/);
  });

  it("allows moving a subtree when it still fits within five levels", () => {
    expect(documentDepthProblem(2, 2)).toBeNull();
  });

  it("refuses moving a subtree whose deepest page would end up past level five", () => {
    expect(documentDepthProblem(2, 3)).toMatch(/at most 5/);
  });
});

describe("Document URLs", () => {
  const planning = { id: "01920000-0000-7000-8000-1a2b3c4d5e6f", title: "Q3 Planning: v2!" };

  it("reads the title and ends with the id", () => {
    expect(documentSlug(planning)).toBe("q3-planning-v2-1a2b3c4d5e6f");
  });

  it("finds the document from its URL", () => {
    expect(documentSlugId("q3-planning-v2-1a2b3c4d5e6f")).toBe("1a2b3c4d5e6f");
  });

  it("is just the id for an untitled document", () => {
    expect(documentSlug({ id: planning.id, title: "" })).toBe("1a2b3c4d5e6f");
  });
});
