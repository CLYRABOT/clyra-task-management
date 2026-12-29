import { describe, expect, it } from "vitest";
import { parseSearchQuery, rankIssues, type SearchableIssue } from "../../index.ts";

const anIssue = (over: Partial<SearchableIssue>): SearchableIssue => ({
  id: over.identifier ?? "x",
  identifier: "ENG-1",
  title: "Untitled",
  stateType: "unstarted",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});
const search = (issues: SearchableIssue[], query: string) =>
  rankIssues(issues, parseSearchQuery(query)).map((i) => i.identifier);

describe("Ranking issue search results", () => {
  const issues = [
    anIssue({ identifier: "ENG-1", title: "Login page crashes", stateType: "completed" }),
    anIssue({ identifier: "ENG-2", title: "Logging is too noisy", stateType: "started" }),
    anIssue({ identifier: "ENG-3", title: "Blog login redirect", stateType: "backlog" }),
    anIssue({ identifier: "ENG-4", title: "Canceled login idea", stateType: "canceled" }),
  ];

  it("matches words by their start and lists open work before done and canceled work", () => {
    // started, then backlog, then completed, then canceled
    expect(search(issues, "log")).toEqual(["ENG-2", "ENG-3", "ENG-1", "ENG-4"]);
  });

  it("finds only issues containing the whole quoted phrase", () => {
    expect(search(issues, '"login page"')).toEqual(["ENG-1"]);
  });

  it("finds only issues containing every word", () => {
    expect(search(issues, "login redirect")).toEqual(["ENG-3"]);
  });

  it("puts the issue with an exactly typed identifier first, even without the dash", () => {
    expect(search(issues, "eng4")[0]).toBe("ENG-4");
  });

  it("finds nothing for an identifier no issue has", () => {
    expect(search(issues, "ENG-9")).toEqual([]);
  });

  it("stays fast on 10k issues (target: under 50 ms on an idle machine)", () => {
    const many = Array.from({ length: 10_000 }, (_, n) =>
      anIssue({
        identifier: `ENG-${n + 1}`,
        title: `Issue ${n} about sync engine number ${n % 97}`,
      }),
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
