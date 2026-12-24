/**
 * The list as the screen draws it: tab → filter → sort → group → rows. Without grouping the
 * list is the nesting tree (an initiative with several parents shows under each, and a parent
 * that doesn't match still shows, dimmed, when something under it does). With grouping, rows
 * are flat inside their groups, because the same tree split across groups would mislead.
 */
import type { InitiativeGraph } from "@clyra/domain";
import type { InitiativeFacts } from "./facts.ts";
import { type FilterGroup, type MatchContext, matchesFilter } from "./filters.ts";
import { groupFacts } from "./grouping.ts";
import { compareFacts } from "./ordering.ts";
import { type Grouping, type InitiativeTab, type Ordering, tabStatuses } from "./view-config.ts";

export type InitiativeRow = {
  /** Unique per position: the path through the tree (or the group) to this row. */
  key: string;
  facts: InitiativeFacts;
  depth: number;
  /** Shown only because something under it matches. */
  dimmed: boolean;
  hasChildren: boolean;
};

export type InitiativeSection = {
  key: string;
  /** The grouped value; null for "No …" and for the single section of an ungrouped list. */
  value: string | null;
  /** Matching initiatives in the section, whether or not it's collapsed. */
  count: number;
  rows: InitiativeRow[];
};

export type ListView = {
  sections: InitiativeSection[];
  /** Initiatives in the tab that match the filters. */
  shown: number;
  /** Initiatives in the tab that the filters hide (for "N hidden by filters"). */
  hidden: number;
};

export type ListInput = {
  facts: readonly InitiativeFacts[];
  graph: InitiativeGraph;
  tab: InitiativeTab;
  filter: FilterGroup;
  ordering: Ordering;
  grouping: Grouping;
  /** Collapsed row keys (tree) and group keys. */
  collapsed: ReadonlySet<string>;
  ctx: MatchContext;
  /** Display name of a grouped value (user, team, label), for ordering groups by name. */
  nameOf?: (value: string) => string;
};

export function buildListView(input: ListInput): ListView {
  const statuses = new Set<string>(tabStatuses(input.tab));
  const inTab = input.facts.filter((f) => statuses.has(f.initiative.status));
  const matching = new Set(
    inTab.filter((f) => matchesFilter(input.filter, f, input.ctx)).map((f) => f.initiative.id),
  );
  const shown = matching.size;
  const hidden = inTab.length - shown;
  const compare = compareFacts(input.ordering);

  if (input.grouping !== "none") {
    const sorted = input.facts.filter((f) => matching.has(f.initiative.id)).sort(compare);
    const sections = groupFacts(sorted, input.grouping, input.nameOf).map((g) => ({
      key: g.key,
      value: g.value,
      count: g.items.length,
      rows: input.collapsed.has(g.key)
        ? []
        : g.items.map((facts) => ({
            key: `${g.key}/${facts.initiative.id}`,
            facts,
            depth: 0,
            dimmed: false,
            hasChildren: false,
          })),
    }));
    return { sections, shown, hidden };
  }

  return {
    sections: [
      { key: "none", value: null, count: shown, rows: treeRows(input, matching, compare) },
    ],
    shown,
    hidden,
  };
}

function treeRows(
  input: ListInput,
  matching: ReadonlySet<string>,
  compare: (a: InitiativeFacts, b: InitiativeFacts) => number,
): InitiativeRow[] {
  const byId = new Map(input.facts.map((f) => [f.initiative.id, f]));
  const { graph } = input;
  // Whether anything at or under `id` matches, memoized; `seen` guards against a bad graph.
  const memo = new Map<string, boolean>();
  const relevant = (id: string, seen = new Set<string>()): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return false;
    seen.add(id);
    const yes = matching.has(id) || (graph.children.get(id) ?? []).some((c) => relevant(c, seen));
    memo.set(id, yes);
    return yes;
  };
  const kids = (id: string) =>
    (graph.children.get(id) ?? [])
      .map((c) => byId.get(c))
      .filter((f): f is InitiativeFacts => !!f && relevant(f.initiative.id))
      .sort(compare);

  const rows: InitiativeRow[] = [];
  const walk = (f: InitiativeFacts, depth: number, path: string, onPath: Set<string>) => {
    const id = f.initiative.id;
    const key = `${path}/${id}`;
    const children = kids(id).filter((c) => !onPath.has(c.initiative.id));
    rows.push({
      key,
      facts: f,
      depth,
      dimmed: !matching.has(id),
      hasChildren: children.length > 0,
    });
    if (input.collapsed.has(key)) return;
    const next = new Set(onPath).add(id);
    for (const c of children) walk(c, depth + 1, key, next);
  };
  const roots = input.facts
    .filter((f) => (graph.parents.get(f.initiative.id) ?? []).every((p) => !byId.has(p)))
    .filter((f) => relevant(f.initiative.id))
    .sort(compare);
  for (const r of roots) walk(r, 0, "", new Set());
  return rows;
}
