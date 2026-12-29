import { describe, expect, it } from "vitest";
import type { SyncedIssue } from "../../../issue/index.ts";
import type { SyncedProject } from "../../../project/index.ts";
import {
  addCondition,
  barConditions,
  EMPTY_VIEW_FILTER,
  freezeMe,
  type IssueViewFilter,
  issueFilterFacts,
  matchesViewFilter,
  projectFilterFacts,
  pruneViewFilter,
  selectedValues,
  toggleSetValue,
  viewFilterSchema,
} from "../../index.ts";

const issue = (over: Partial<SyncedIssue> = {}): SyncedIssue =>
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

const facts = (i: SyncedIssue) =>
  issueFilterFacts(i, {
    stateType: (id) => (id === "s-done" ? "completed" : "started"),
    labelIds: () => ["bug"],
    subscriberIds: () => ["bob"],
    identifier: (x) => `ENG-${x.number}`,
  });

const ctx = { viewerId: "ada", now: new Date("2026-12-25T12:00:00Z"), timeZone: "UTC" };
const match = (filter: IssueViewFilter, i = issue()) => matchesViewFilter(filter, facts(i), ctx);
const and = (...children: IssueViewFilter["children"]): IssueViewFilter => ({
  kind: "group",
  combinator: "and",
  children,
});

describe("view filters", () => {
  it("matches set fields, me and none", () => {
    expect(match(and({ kind: "set", field: "creator", op: "is", values: ["me"] }))).toBe(true);
    expect(match(and({ kind: "set", field: "assignee", op: "is", values: ["none"] }))).toBe(true);
    expect(match(and({ kind: "set", field: "assignee", op: "isNot", values: ["none"] }))).toBe(
      false,
    );
    expect(match(and({ kind: "set", field: "statusType", op: "is", values: ["started"] }))).toBe(
      true,
    );
    expect(match(and({ kind: "set", field: "label", op: "isNot", values: ["bug"] }))).toBe(false);
    expect(match(and({ kind: "set", field: "subscriber", op: "is", values: ["bob"] }))).toBe(true);
    expect(match(and({ kind: "set", field: "estimate", op: "is", values: ["none"] }))).toBe(true);
  });

  it("matches dates: before, after, in the last days, today and yesterday, empty", () => {
    expect(match(and({ kind: "date", field: "createdAt", op: "before", date: "2026-12-21" }))).toBe(
      true,
    );
    expect(match(and({ kind: "date", field: "createdAt", op: "after", date: "2026-12-20" }))).toBe(
      false,
    );
    expect(match(and({ kind: "date", field: "updatedAt", op: "inLast", days: 2 }))).toBe(true);
    expect(match(and({ kind: "date", field: "updatedAt", op: "on", day: "yesterday" }))).toBe(true);
    expect(match(and({ kind: "date", field: "updatedAt", op: "on", day: "today" }))).toBe(false);
    expect(match(and({ kind: "date", field: "dueDate", op: "empty" }))).toBe(true);
    const due = issue({ dueDate: "2026-12-27" });
    expect(match(and({ kind: "date", field: "dueDate", op: "inNext", days: 3 }), due)).toBe(true);
  });

  it("reads Today in the view's time zone", () => {
    const late = issue({ updatedAt: "2026-12-25T23:30:00Z" });
    const f = and({ kind: "date", field: "updatedAt", op: "on", day: "today" });
    expect(matchesViewFilter(f, facts(late), ctx)).toBe(true);
    // 23:30 UTC on the 25th is already the 26th in Tokyo, while "now" there is the 25th.
    expect(matchesViewFilter(f, facts(late), { ...ctx, timeZone: "Asia/Tokyo" })).toBe(false);
  });

  it("searches the title and identifier, and combines groups", () => {
    expect(match(and({ kind: "text", op: "contains", value: "eng-7" }))).toBe(true);
    const either: IssueViewFilter = {
      kind: "group",
      combinator: "or",
      children: [
        { kind: "set", field: "priority", op: "is", values: ["1"] },
        { kind: "text", op: "contains", value: "login" },
      ],
    };
    expect(match(either)).toBe(true);
    expect(match(EMPTY_VIEW_FILTER)).toBe(true);
  });

  it("validates per kind and rejects other kinds' fields and deep trees", () => {
    const schema = viewFilterSchema("issue");
    expect(
      schema.safeParse(and({ kind: "set", field: "cycle", op: "is", values: ["c"] })).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        kind: "group",
        combinator: "and",
        children: [{ kind: "set", field: "lead", op: "is", values: ["x"] }],
      }).success,
    ).toBe(false);
    let deep: unknown = and();
    for (let i = 0; i < 5; i++) deep = { kind: "group", combinator: "and", children: [deep] };
    expect(schema.safeParse(deep).success).toBe(false);
    expect(viewFilterSchema("project").safeParse(and()).success).toBe(true);
  });

  it("edits a filter bar: toggles, adds, prunes and freezes me", () => {
    let f: IssueViewFilter = toggleSetValue(EMPTY_VIEW_FILTER as IssueViewFilter, "label", "bug");
    f = toggleSetValue(f, "label", "ui");
    expect(selectedValues(f, "label")).toEqual(["bug", "ui"]);
    f = toggleSetValue(toggleSetValue(f, "label", "bug"), "label", "ui");
    expect(f.children).toEqual([]);
    f = addCondition(f, { kind: "set", field: "assignee", op: "is", values: ["me"] });
    expect(barConditions(f)).toHaveLength(1);
    expect(freezeMe(f, "ada")).toMatchObject({ children: [{ values: ["ada"] }] });
    const pruned = pruneViewFilter(
      and(
        { kind: "set", field: "label", op: "is", values: [] },
        { kind: "text", op: "contains", value: " " },
      ),
    );
    expect(pruned.children).toEqual([]);
  });

  it("reads projects", () => {
    const project = {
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
    const pf = projectFilterFacts(project, {
      initiativeIds: () => ["init"],
      health: () => "at_risk",
    });
    const f = {
      kind: "group" as const,
      combinator: "and" as const,
      children: [
        { kind: "set" as const, field: "lead" as const, op: "is" as const, values: ["me"] },
        { kind: "set" as const, field: "health" as const, op: "is" as const, values: ["at_risk"] },
        { kind: "date" as const, field: "targetDate" as const, op: "empty" as const },
      ],
    };
    expect(matchesViewFilter(f, pf, ctx)).toBe(true);
  });
});
