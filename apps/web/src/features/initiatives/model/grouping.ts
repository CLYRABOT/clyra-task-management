/**
 * Groups for the initiatives list. An initiative with several teams or labels shows in each of
 * their groups; one with none goes in the "No …" group, which always comes last.
 */
import { INITIATIVE_STATUSES } from "@clyra/domain";
import type { InitiativeFacts } from "./facts.ts";
import { healthRank, priorityRank } from "./ordering.ts";
import type { Grouping } from "./view-config.ts";

export type InitiativeGroup = {
  /** Stable id for React keys and collapsed state: `<grouping>:<value>`. */
  key: string;
  /** The grouped value (a status, a user id, a priority as text…); null is the "No …" group. */
  value: string | null;
  items: InitiativeFacts[];
};

function valuesOf(f: InitiativeFacts, grouping: Exclude<Grouping, "none">): string[] {
  const i = f.initiative;
  switch (grouping) {
    case "status":
      return [i.status];
    case "priority":
      return [String(i.priority)];
    case "owner":
      return i.ownerId ? [i.ownerId] : [];
    case "health":
      return f.health ? [f.health] : [];
    case "team":
      return f.teamIds;
    case "label":
      return i.labelIds;
  }
}

/** Order of groups: fixed for statuses, priorities and health; by name for the rest. */
function compareValues(
  grouping: Exclude<Grouping, "none">,
  nameOf: (value: string) => string,
): (a: string, b: string) => number {
  switch (grouping) {
    case "status": {
      const rank = (s: string) => INITIATIVE_STATUSES.findIndex((x) => x.id === s);
      return (a, b) => rank(a) - rank(b);
    }
    case "priority":
      return (a, b) => priorityRank(Number(a)) - priorityRank(Number(b));
    case "health":
      return (a, b) => healthRank(a) - healthRank(b);
    default:
      return (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: "base" });
  }
}

/**
 * `facts` arrive already sorted; each group keeps that order. With no grouping there is one
 * group (value null) holding everything.
 */
export function groupFacts(
  facts: readonly InitiativeFacts[],
  grouping: Grouping,
  nameOf: (value: string) => string = (v) => v,
): InitiativeGroup[] {
  if (grouping === "none") return [{ key: "none", value: null, items: [...facts] }];
  const buckets = new Map<string | null, InitiativeFacts[]>();
  for (const f of facts) {
    const values = valuesOf(f, grouping);
    for (const v of values.length ? values : [null]) {
      const list = buckets.get(v);
      if (list) list.push(f);
      else buckets.set(v, [f]);
    }
  }
  const compare = compareValues(grouping, nameOf);
  return [...buckets.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : compare(a, b)))
    .map(([value, items]) => ({ key: `${grouping}:${value ?? "none"}`, value, items }));
}
