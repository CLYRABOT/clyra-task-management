import { initiativeGraph, type SyncedInitiative } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { buildInitiativeFacts, type InitiativeFacts } from "../../model/facts.ts";
import {
  addCondition,
  barConditions,
  EMPTY_FILTER,
  type FilterGroup,
  isEmptyFilter,
  ME,
  matchesFilter,
  NONE,
  pruneFilter,
  selectedValues,
  toggleSetValue,
} from "../../model/filters.ts";
import { groupFacts } from "../../model/grouping.ts";
import { sortFacts } from "../../model/ordering.ts";
import { buildListView } from "../../model/rows.ts";

const NOW = new Date("2026-12-24T12:00:00Z");
const ctx = { viewerId: "u-me", now: NOW };

let n = 0;
function initiative(over: Partial<SyncedInitiative> = {}): SyncedInitiative {
  n++;
  return {
    id: `i${n}`,
    workspaceId: "w",
    number: n,
    name: `Goal ${n}`,
    summary: null,
    description: null,
    icon: null,
    color: null,
    status: "active",
    priority: 0,
    ownerId: null,
    creatorId: null,
    labelIds: [],
    targetDate: null,
    targetDateResolution: null,
    sortOrder: n,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    ...over,
  };
}

const facts = (i: SyncedInitiative, over: Partial<InitiativeFacts> = {}): InitiativeFacts => ({
  initiative: i,
  projectIds: [],
  activeProjectIds: [],
  teamIds: [],
  health: null,
  healthUpdatedAt: null,
  progress: 0,
  ...over,
});

const and = (...children: FilterGroup["children"]): FilterGroup => ({
  kind: "group",
  combinator: "and",
  children,
});
const or = (...children: FilterGroup["children"]): FilterGroup => ({
  kind: "group",
  combinator: "or",
  children,
});

describe("buildInitiativeFacts", () => {
  it("rolls projects, active projects, teams and progress up through sub-initiatives", () => {
    const parent = initiative();
    const child = initiative();
    const graph = initiativeGraph([{ initiativeId: child.id, parentId: parent.id }]);
    const [p] = buildInitiativeFacts({
      initiatives: [parent, child],
      graph,
      projectLinks: [
        { initiativeId: parent.id, projectId: "pa" },
        { initiativeId: child.id, projectId: "pb" },
        { initiativeId: child.id, projectId: "hidden" },
      ],
      projects: [
        { id: "pa", status: "started", teamIds: ["t2"] },
        { id: "pb", status: "planned", teamIds: ["t1", "t2"] },
      ],
      latestUpdates: new Map([[parent.id, { health: "at_risk", createdAt: "2026-12-20" }]]),
      progress: new Map([
        ["pa", { total: 4, done: 1 }],
        ["pb", { total: 4, done: 3 }],
      ]),
    });
    expect(p?.projectIds.sort()).toEqual(["pa", "pb"]);
    expect(p?.activeProjectIds).toEqual(["pa"]);
    expect(p?.teamIds).toEqual(["t1", "t2"]);
    expect(p?.health).toBe("at_risk");
    expect(p?.progress).toBe(0.5);
  });
});

describe("filters", () => {
  const mine = facts(initiative({ ownerId: "u-me", priority: 1, labelIds: ["l1"] }), {
    teamIds: ["t1"],
    health: "on_track",
  });
  const theirs = facts(initiative({ ownerId: "u-2", name: "Ship billing", summary: "Stripe" }));
  const nobody = facts(initiative({ targetDate: "2027-01-10" }));

  const pick = (filter: FilterGroup) =>
    [mine, theirs, nobody].filter((f) => matchesFilter(filter, f, ctx)).map((f) => f.initiative.id);

  it("matches the current user, unset fields, and negation", () => {
    const owner = (op: "is" | "isNot", values: string[]) =>
      and({ kind: "set", field: "owner", op, values });
    expect(pick(owner("is", [ME]))).toEqual([mine.initiative.id]);
    expect(pick(owner("is", [NONE]))).toEqual([nobody.initiative.id]);
    expect(pick(owner("isNot", [ME, NONE]))).toEqual([theirs.initiative.id]);
  });

  it("matches multi-valued fields by any value", () => {
    expect(pick(and({ kind: "set", field: "team", op: "is", values: ["t1", "t9"] }))).toEqual([
      mine.initiative.id,
    ]);
    expect(pick(and({ kind: "set", field: "label", op: "is", values: [NONE] }))).toHaveLength(2);
    expect(pick(and({ kind: "set", field: "health", op: "is", values: [NONE] }))).toHaveLength(2);
    expect(pick(and({ kind: "set", field: "priority", op: "is", values: ["1"] }))).toEqual([
      mine.initiative.id,
    ]);
  });

  it("searches name and summary, and compares dates", () => {
    expect(pick(and({ kind: "text", op: "contains", value: "stripe" }))).toEqual([
      theirs.initiative.id,
    ]);
    expect(pick(and({ kind: "date", field: "targetDate", op: "inNext", days: 30 }))).toEqual([
      nobody.initiative.id,
    ]);
    expect(pick(and({ kind: "date", field: "targetDate", op: "empty" }))).toHaveLength(2);
    expect(
      pick(and({ kind: "date", field: "createdAt", op: "before", date: "2026-12-02" })),
    ).toHaveLength(3);
    expect(pick(and({ kind: "date", field: "updatedAt", op: "inLast", days: 7 }))).toEqual([]);
  });

  it("combines nested AND/OR groups; an empty group matches everything", () => {
    const tree = or(
      and(
        { kind: "set", field: "owner", op: "is", values: [ME] },
        { kind: "set", field: "health", op: "is", values: ["on_track"] },
      ),
      { kind: "text", op: "contains", value: "billing" },
    );
    expect(pick(tree)).toEqual([mine.initiative.id, theirs.initiative.id]);
    expect(pick(EMPTY_FILTER)).toHaveLength(3);
    expect(pick(or())).toHaveLength(3);
  });

  it("edits the top level for the filter bar", () => {
    let f = toggleSetValue(EMPTY_FILTER, "status", "active");
    f = toggleSetValue(f, "status", "planned");
    expect(selectedValues(f, "status")).toEqual(["active", "planned"]);
    f = toggleSetValue(f, "status", "active");
    f = toggleSetValue(f, "status", "planned");
    expect(isEmptyFilter(f)).toBe(true);

    const advanced = or(
      { kind: "text", op: "contains", value: "a" },
      { kind: "text", op: "contains", value: "b" },
    );
    expect(barConditions(advanced)).toBeNull();
    const wrapped = addCondition(advanced, { kind: "text", op: "contains", value: "c" });
    expect(wrapped.combinator).toBe("and");
    expect(wrapped.children).toHaveLength(2);
    expect(barConditions(wrapped)).toBeNull();
  });
});

describe("ordering and grouping", () => {
  const a = facts(initiative({ name: "beta", priority: 0, targetDate: null }), { health: null });
  const b = facts(initiative({ name: "Alpha", priority: 2, targetDate: "2027-03-01" }), {
    health: "off_track",
    healthUpdatedAt: "2026-12-10",
    teamIds: ["t1", "t2"],
  });
  const c = facts(initiative({ name: "gamma", priority: 1, targetDate: "2027-01-01" }), {
    health: "on_track",
    healthUpdatedAt: "2026-12-20",
    teamIds: ["t2"],
  });
  const names = (xs: InitiativeFacts[]) => xs.map((x) => x.initiative.name);

  it("sorts with no priority, no date and no health last", () => {
    expect(names(sortFacts([a, b, c], "name"))).toEqual(["Alpha", "beta", "gamma"]);
    expect(names(sortFacts([a, b, c], "priority"))).toEqual(["gamma", "Alpha", "beta"]);
    expect(names(sortFacts([a, b, c], "targetDate"))).toEqual(["gamma", "Alpha", "beta"]);
    expect(names(sortFacts([a, b, c], "healthUpdated"))).toEqual(["gamma", "Alpha", "beta"]);
  });

  it("puts an initiative in each of its groups and the empty group last", () => {
    const groups = groupFacts([a, b, c], "team", (t) => ({ t1: "Zeta", t2: "Apps" })[t] ?? t);
    expect(groups.map((g) => [g.value, names(g.items)])).toEqual([
      ["t2", ["Alpha", "gamma"]],
      ["t1", ["Alpha"]],
      [null, ["beta"]],
    ]);
    expect(groupFacts([a, b, c], "health").map((g) => g.value)).toEqual([
      "on_track",
      "off_track",
      null,
    ]);
  });
});

describe("buildListView", () => {
  it("shows the tree with dimmed parents, counts hidden, and collapses", () => {
    const parent = facts(initiative({ status: "planned", name: "Parent" }));
    const child = facts(initiative({ status: "active", name: "Child", ownerId: "u-me" }));
    const other = facts(initiative({ status: "active", name: "Other" }));
    const graph = initiativeGraph([
      { initiativeId: child.initiative.id, parentId: parent.initiative.id },
    ]);
    const base = {
      facts: [parent, child, other],
      graph,
      tab: "active" as const,
      ordering: "name" as const,
      grouping: "none" as const,
      collapsed: new Set<string>(),
      ctx,
    };
    const mineOnly = and({ kind: "set", field: "owner", op: "is", values: [ME] });
    const view = buildListView({ ...base, filter: mineOnly });
    expect(view.shown).toBe(1);
    expect(view.hidden).toBe(1);
    const rows = view.sections[0]?.rows ?? [];
    expect(rows.map((r) => [r.facts.initiative.name, r.depth, r.dimmed])).toEqual([
      ["Parent", 0, true],
      ["Child", 1, false],
    ]);

    const collapsed = buildListView({
      ...base,
      filter: EMPTY_FILTER,
      collapsed: new Set([rows[0]?.key ?? ""]),
    });
    expect(collapsed.sections[0]?.rows.map((r) => r.facts.initiative.name)).toEqual([
      "Other",
      "Parent",
    ]);

    const grouped = buildListView({ ...base, filter: EMPTY_FILTER, grouping: "owner" });
    expect(grouped.sections.map((s) => [s.value, s.count])).toEqual([
      ["u-me", 1],
      [null, 1],
    ]);
  });
});

describe("pruneFilter", () => {
  it("drops unfinished conditions and the groups they leave empty", () => {
    const tree = or(
      and(
        { kind: "set", field: "status", op: "is", values: [] },
        { kind: "text", op: "contains", value: "  " },
      ),
      { kind: "set", field: "owner", op: "is", values: [ME] },
      { kind: "date", field: "targetDate", op: "empty" },
    );
    expect(pruneFilter(tree)).toEqual(
      or(
        { kind: "set", field: "owner", op: "is", values: [ME] },
        { kind: "date", field: "targetDate", op: "empty" },
      ),
    );
    expect(pruneFilter(and({ kind: "set", field: "label", op: "is", values: [] }))).toEqual(
      EMPTY_FILTER,
    );
  });
});
