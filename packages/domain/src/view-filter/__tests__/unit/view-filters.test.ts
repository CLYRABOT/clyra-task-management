import { describe, expect, it } from "vitest";
import type { SyncedIssue } from "../../../issue/index.ts";
import type { SyncedProject } from "../../../project/index.ts";
import {
  EMPTY_VIEW_FILTER,
  type IssueViewFilter,
  issueFilterFacts,
  matchesViewFilter,
  projectFilterFacts,
  viewFilterSchema,
} from "../../index.ts";

/**
 * ENG-7 "Fix the login form": made by Ada on 20 Dec, last changed 24 Dec, started, unassigned,
 * no estimate or due date, labelled bug, with Bob subscribed.
 */
const loginIssue = (over: Partial<SyncedIssue> = {}): SyncedIssue =>
  ({
    id: "i1",
    teamId: "t1",
    number: 7,
    title: "Fix the login form",
    stateId: "s-started",
    assigneeId: null,
    creatorId: "ada",
    priority: 2,
    estimate: null,
    parentId: null,
    dueDate: null,
    projectId: null,
    milestoneId: null,
    cycleId: null,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    createdAt: "2026-12-20T10:00:00Z",
    updatedAt: "2026-12-24T10:00:00Z",
    ...over,
  }) as SyncedIssue;

const factsOf = (i: SyncedIssue) =>
  issueFilterFacts(i, {
    stateType: (id) => (id === "s-done" ? "completed" : "started"),
    labelIds: () => ["bug"],
    subscriberIds: () => ["bob"],
    identifier: (x) => `ENG-${x.number}`,
  });

// Ada looks at the view at noon UTC on 25 December.
const adaAtNoon = { viewerId: "ada", now: new Date("2026-12-25T12:00:00Z"), timeZone: "UTC" };
const shows = (filter: IssueViewFilter, i = loginIssue()) =>
  matchesViewFilter(filter, factsOf(i), adaAtNoon);
const all = (...children: IssueViewFilter["children"]): IssueViewFilter => ({
  kind: "group",
  combinator: "and",
  children,
});

describe("Issue views: people, labels and other fields", () => {
  it("reads 'me' as the person looking at the view", () => {
    expect(shows(all({ kind: "set", field: "creator", op: "is", values: ["me"] }))).toBe(true);
  });

  it("matches 'No assignee' for an unassigned issue", () => {
    expect(shows(all({ kind: "set", field: "assignee", op: "is", values: ["none"] }))).toBe(true);
  });

  it("excludes an unassigned issue from 'assignee is not none'", () => {
    const assigned = all({ kind: "set", field: "assignee", op: "isNot", values: ["none"] });
    expect(shows(assigned)).toBe(false);
  });

  it("matches by status type", () => {
    const started = all({ kind: "set", field: "statusType", op: "is", values: ["started"] });
    expect(shows(started)).toBe(true);
  });

  it("excludes an issue carrying a label the view says it must not have", () => {
    expect(shows(all({ kind: "set", field: "label", op: "isNot", values: ["bug"] }))).toBe(false);
  });

  it("matches by subscriber", () => {
    expect(shows(all({ kind: "set", field: "subscriber", op: "is", values: ["bob"] }))).toBe(true);
  });

  it("matches 'No estimate' for an issue without an estimate", () => {
    expect(shows(all({ kind: "set", field: "estimate", op: "is", values: ["none"] }))).toBe(true);
  });
});

describe("Issue views: dates", () => {
  it("matches created before a date", () => {
    const before = all({ kind: "date", field: "createdAt", op: "before", date: "2026-12-21" });
    expect(shows(before)).toBe(true);
  });

  it("excludes an issue created on the 'after' date itself", () => {
    const after = all({ kind: "date", field: "createdAt", op: "after", date: "2026-12-20" });
    expect(shows(after)).toBe(false);
  });

  it("matches changed in the last two days", () => {
    expect(shows(all({ kind: "date", field: "updatedAt", op: "inLast", days: 2 }))).toBe(true);
  });

  it("matches changed yesterday and not today", () => {
    expect(shows(all({ kind: "date", field: "updatedAt", op: "on", day: "yesterday" }))).toBe(true);
    expect(shows(all({ kind: "date", field: "updatedAt", op: "on", day: "today" }))).toBe(false);
  });

  it("matches an issue without a due date to 'due date is empty'", () => {
    expect(shows(all({ kind: "date", field: "dueDate", op: "empty" }))).toBe(true);
  });

  it("matches due in the next three days", () => {
    const dueSoon = loginIssue({ dueDate: "2026-12-27" });
    expect(shows(all({ kind: "date", field: "dueDate", op: "inNext", days: 3 }), dueSoon)).toBe(
      true,
    );
  });

  it("reads Today in the view's time zone", () => {
    // Given an issue changed at 23:30 UTC on the 25th, which is already the 26th in Tokyo
    const late = factsOf(loginIssue({ updatedAt: "2026-12-25T23:30:00Z" }));
    const today = all({ kind: "date", field: "updatedAt", op: "on", day: "today" });
    // Then it was changed today in UTC, but not in Tokyo (where "now" is still the 25th)
    expect(matchesViewFilter(today, late, adaAtNoon)).toBe(true);
    expect(matchesViewFilter(today, late, { ...adaAtNoon, timeZone: "Asia/Tokyo" })).toBe(false);
  });
});

describe("Issue views: text and groups", () => {
  it("finds an issue by its identifier, in any case", () => {
    expect(shows(all({ kind: "text", op: "contains", value: "eng-7" }))).toBe(true);
  });

  it("matches an 'any of' group when one condition holds", () => {
    // Given priority 1 (not true) or the title contains "login" (true)
    const either: IssueViewFilter = {
      kind: "group",
      combinator: "or",
      children: [
        { kind: "set", field: "priority", op: "is", values: ["1"] },
        { kind: "text", op: "contains", value: "login" },
      ],
    };
    expect(shows(either)).toBe(true);
  });

  it("shows every issue when the view has no filter", () => {
    expect(shows(EMPTY_VIEW_FILTER)).toBe(true);
  });
});

describe("Project views", () => {
  it("matches a project by lead, health and an empty target date", () => {
    // Given Launch, led by Ada, at risk, with no target date
    const launch = {
      id: "p1",
      name: "Launch",
      summary: "Ship it",
      status: "started",
      priority: 1,
      leadId: "ada",
      memberIds: ["bob"],
      creatorId: null,
      teamIds: ["t1"],
      labelIds: [],
      startDate: "2026-12-01",
      targetDate: null,
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      completedAt: null,
    } as unknown as SyncedProject;
    const facts = projectFilterFacts(launch, {
      initiativeIds: () => ["init"],
      health: () => "at_risk",
    });
    const myAtRiskUndated = {
      kind: "group" as const,
      combinator: "and" as const,
      children: [
        { kind: "set" as const, field: "lead" as const, op: "is" as const, values: ["me"] },
        { kind: "set" as const, field: "health" as const, op: "is" as const, values: ["at_risk"] },
        { kind: "date" as const, field: "targetDate" as const, op: "empty" as const },
      ],
    };
    expect(matchesViewFilter(myAtRiskUndated, facts, adaAtNoon)).toBe(true);
  });
});

describe("Saving a view filter", () => {
  const issueFilter = viewFilterSchema("issue");

  it("accepts an issue field on an issue view", () => {
    const byCycle = all({ kind: "set", field: "cycle", op: "is", values: ["c"] });
    expect(issueFilter.safeParse(byCycle).success).toBe(true);
  });

  it("refuses a project field on an issue view", () => {
    const byLead = {
      kind: "group",
      combinator: "and",
      children: [{ kind: "set", field: "lead", op: "is", values: ["x"] }],
    };
    expect(issueFilter.safeParse(byLead).success).toBe(false);
  });

  it("refuses groups nested too deep", () => {
    // Given six groups, each inside the last
    let deep: unknown = all();
    for (let i = 0; i < 5; i++) deep = { kind: "group", combinator: "and", children: [deep] };
    expect(issueFilter.safeParse(deep).success).toBe(false);
  });

  it("accepts an empty filter on a project view", () => {
    expect(viewFilterSchema("project").safeParse(all()).success).toBe(true);
  });
});
