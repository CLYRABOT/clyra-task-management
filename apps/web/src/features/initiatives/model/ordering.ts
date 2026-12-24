/** Sort orders for the initiatives list. */
import { INITIATIVE_STATUSES, PROJECT_HEALTH } from "@clyra/domain";
import type { InitiativeFacts } from "./facts.ts";
import type { Ordering } from "./view-config.ts";

const statusRank = (s: string) => INITIATIVE_STATUSES.findIndex((x) => x.id === s);
/** Urgent first, "No priority" (0) last. */
export const priorityRank = (p: number) => (p === 0 ? 5 : p);
export const healthRank = (h: string | null) =>
  h === null ? PROJECT_HEALTH.length : PROJECT_HEALTH.findIndex((x) => x.id === h);

/** Nulls go last whichever way the rest sorts. */
function nullsLast(a: string | null, b: string | null, dir: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -dir : dir;
}

const byName = (a: InitiativeFacts, b: InitiativeFacts) =>
  a.initiative.name.localeCompare(b.initiative.name, undefined, { sensitivity: "base" });
const byManual = (a: InitiativeFacts, b: InitiativeFacts) =>
  a.initiative.sortOrder - b.initiative.sortOrder || byName(a, b);

export function compareFacts(
  ordering: Ordering,
): (a: InitiativeFacts, b: InitiativeFacts) => number {
  switch (ordering) {
    case "name":
      return byName;
    case "manual":
      return byManual;
    case "status":
      return (a, b) =>
        statusRank(a.initiative.status) - statusRank(b.initiative.status) || byManual(a, b);
    case "priority":
      return (a, b) =>
        priorityRank(a.initiative.priority) - priorityRank(b.initiative.priority) || byManual(a, b);
    case "updated":
      return (a, b) => b.initiative.updatedAt.localeCompare(a.initiative.updatedAt);
    case "healthUpdated":
      return (a, b) => nullsLast(a.healthUpdatedAt, b.healthUpdatedAt, -1) || byManual(a, b);
    case "targetDate":
      return (a, b) =>
        nullsLast(a.initiative.targetDate, b.initiative.targetDate, 1) || byManual(a, b);
  }
}

export function sortFacts(
  facts: readonly InitiativeFacts[],
  ordering: Ordering,
): InitiativeFacts[] {
  return [...facts].sort(compareFacts(ordering));
}
