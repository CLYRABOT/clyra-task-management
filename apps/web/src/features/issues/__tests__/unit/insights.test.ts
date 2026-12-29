import type { SyncedIssue } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import type { GroupContext } from "../../lib/display.ts";
import { insightBuckets } from "../../lib/insights.ts";

const issue = (over: Partial<SyncedIssue>) =>
  ({
    id: Math.random().toString(36),
    number: 1,
    priority: 0,
    estimate: null,
    completedAt: null,
    createdAt: "2026-10-03T00:00:00.000Z",
    ...over,
  }) as SyncedIssue;

const ctx: GroupContext = {
  states: new Map(),
  users: new Map(),
  projects: new Map(),
  cycles: new Map(),
  labelsByIssue: new Map(),
};

describe("insightBuckets", () => {
  it("fills quiet months between the first and last", () => {
    const issues = [
      issue({ createdAt: "2026-10-03T00:00:00.000Z" }),
      issue({ createdAt: "2026-12-20T00:00:00.000Z" }),
      issue({ createdAt: "2026-12-21T00:00:00.000Z" }),
    ];
    expect(
      insightBuckets(issues, "createdMonth", "count", ctx).map((b) => [b.label, b.value]),
    ).toEqual([
      ["Oct 2026", 1],
      ["Nov 2026", 0],
      ["Dec 2026", 2],
    ]);
  });

  it("sums estimates per property group and skips unfinished issues by completed date", () => {
    const issues = [
      issue({ priority: 1, estimate: 3 }),
      issue({ priority: 1, estimate: 2, completedAt: "2026-12-01T00:00:00.000Z" }),
      issue({ priority: 0 }),
    ];
    expect(
      insightBuckets(issues, "priority", "estimate", ctx).map((b) => [b.label, b.value]),
    ).toEqual([
      ["Urgent", 5],
      ["No priority", 0],
    ]);
    expect(insightBuckets(issues, "completedMonth", "count", ctx)).toHaveLength(1);
  });
});
