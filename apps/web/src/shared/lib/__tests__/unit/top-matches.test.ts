import { describe, expect, it } from "vitest";
import { matchesQuery, topMatches } from "../../top-matches.ts";

describe("matchesQuery", () => {
  it("matches every word, in any order and case", () => {
    expect(matchesQuery("ENG-12 Fix login redirect", "redirect eng")).toBe(true);
    expect(matchesQuery("ENG-12 Fix login redirect", "logout")).toBe(false);
    expect(matchesQuery("anything", "  ")).toBe(true);
  });
});

describe("topMatches", () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ id: i, title: `Issue ${i}` }));

  it("caps the list but counts every match", () => {
    const { shown, total } = topMatches(items, (x) => x.title, "", 50);
    expect(shown).toHaveLength(50);
    expect(total).toBe(500);
  });

  it("finds items past the cap when searched", () => {
    const { shown } = topMatches(items, (x) => x.title, "Issue 499", 50);
    expect(shown.map((x) => x.id)).toEqual([499]);
  });

  it("keeps the selection even beyond the cap", () => {
    const { shown } = topMatches(
      items,
      (x) => x.title,
      "",
      10,
      (x) => x.id === 400,
    );
    expect(shown).toHaveLength(11);
    expect(shown.at(-1)?.id).toBe(400);
  });
});
