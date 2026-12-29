import { describe, expect, it } from "vitest";
import { parseSearchQuery } from "../../parse.ts";
import { rankIssues, type SearchableIssue } from "../../rank.ts";

const issue = (over: Partial<SearchableIssue>): SearchableIssue => ({
  id: over.identifier ?? "x",
  identifier: "ENG-1",
  title: "Untitled",
  stateType: "unstarted",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("rankIssues", () => {
  const issues = [
    issue({ identifier: "ENG-1", title: "Login page crashes", stateType: "completed" }),
    issue({ identifier: "ENG-2", title: "Logging is too noisy", stateType: "started" }),
    issue({ identifier: "ENG-3", title: "Blog login redirect", stateType: "backlog" }),
    issue({ identifier: "ENG-4", title: "Canceled login idea", stateType: "canceled" }),
  ];

  it("matches word prefixes and ranks by state group", () => {
    const ids = rankIssues(issues, parseSearchQuery("log")).map((i) => i.identifier);
    expect(ids).toEqual(["ENG-2", "ENG-3", "ENG-1", "ENG-4"]);
  });

  it("requires every term and phrase", () => {
    expect(rankIssues(issues, parseSearchQuery('"login page"')).map((i) => i.identifier)).toEqual([
      "ENG-1",
    ]);
    expect(rankIssues(issues, parseSearchQuery("login redirect"))).toHaveLength(1);
  });

  it("puts an exact identifier first, in either form", () => {
    expect(rankIssues(issues, parseSearchQuery("eng4"))[0]?.identifier).toBe("ENG-4");
    expect(rankIssues(issues, parseSearchQuery("ENG-9"))).toEqual([]);
  });

  it("stays fast on 10k issues (target: under 50 ms on an idle machine)", () => {
    const many = Array.from({ length: 10_000 }, (_, n) =>
      issue({ identifier: `ENG-${n + 1}`, title: `Issue ${n} about sync engine number ${n % 97}` }),
    );
    rankIssues(many, parseSearchQuery("sync 42"));
    // Wall-clock timing on a shared machine (all packages' tests at once, an e2e run, CI) is noisy:
    // take the best of ten and allow 3x the 50 ms target. A real regression (say, quadratic work)
    // costs seconds, so this still catches it without failing on a busy box.
    let best = Number.POSITIVE_INFINITY;
    let hits: ReturnType<typeof rankIssues> = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      hits = rankIssues(many, parseSearchQuery("sync eng"));
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(150);
    expect(hits.length).toBeGreaterThan(0);
  });
});
