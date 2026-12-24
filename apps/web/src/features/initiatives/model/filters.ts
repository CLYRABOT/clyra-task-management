/**
 * Initiative filters as one tree. The filter bar shows a top-level AND of plain conditions as
 * chips; the advanced builder edits any tree of AND/OR groups. `"me"` stands for whoever is
 * looking, so a saved view works for everyone; `"none"` matches an unset field.
 */
import { z } from "zod";
import type { InitiativeFacts } from "./facts.ts";

export const SET_FIELDS = [
  "status",
  "priority",
  "owner",
  "creator",
  "team",
  "label",
  "health",
] as const;
export type SetField = (typeof SET_FIELDS)[number];

export const DATE_FIELDS = ["targetDate", "createdAt", "updatedAt", "completedAt"] as const;
export type DateField = (typeof DATE_FIELDS)[number];

export const ME = "me";
export const NONE = "none";

export type SetCondition = {
  kind: "set";
  field: SetField;
  /** `is`: has any of the values. `isNot`: has none of them. */
  op: "is" | "isNot";
  values: string[];
};

type DateBase = { kind: "date"; field: DateField };
export type DateCondition =
  | (DateBase & { op: "before"; date: string })
  | (DateBase & { op: "after"; date: string })
  | (DateBase & { op: "inLast"; days: number })
  | (DateBase & { op: "inNext"; days: number })
  | (DateBase & { op: "empty" })
  | (DateBase & { op: "notEmpty" });

export type TextCondition = { kind: "text"; op: "contains" | "notContains"; value: string };

export type Condition = SetCondition | DateCondition | TextCondition;
export type FilterGroup = { kind: "group"; combinator: "and" | "or"; children: FilterNode[] };
export type FilterNode = Condition | FilterGroup;

export const EMPTY_FILTER: FilterGroup = { kind: "group", combinator: "and", children: [] };

/* ---- persisted shape (localStorage), checked on the way back in ---- */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const conditionSchema: z.ZodType<Condition> = z.union([
  z.object({
    kind: z.literal("set"),
    field: z.enum(SET_FIELDS),
    op: z.enum(["is", "isNot"]),
    values: z.array(z.string().max(64)).max(200),
  }),
  z.object({
    kind: z.literal("date"),
    field: z.enum(DATE_FIELDS),
    op: z.enum(["before", "after"]),
    date: isoDay,
  }),
  z.object({
    kind: z.literal("date"),
    field: z.enum(DATE_FIELDS),
    op: z.enum(["inLast", "inNext"]),
    days: z.number().int().min(1).max(3650),
  }),
  z.object({
    kind: z.literal("date"),
    field: z.enum(DATE_FIELDS),
    op: z.enum(["empty", "notEmpty"]),
  }),
  z.object({
    kind: z.literal("text"),
    op: z.enum(["contains", "notContains"]),
    value: z.string().max(200),
  }),
]);
export const filterGroupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    kind: z.literal("group"),
    combinator: z.enum(["and", "or"]),
    children: z.array(z.union([conditionSchema, filterGroupSchema])).max(50),
  }),
);

/* ---- matching ---- */

export type MatchContext = { viewerId: string; now: Date };

function setValues(f: InitiativeFacts, field: SetField): string[] {
  const i = f.initiative;
  switch (field) {
    case "status":
      return [i.status];
    case "priority":
      return [String(i.priority)];
    case "owner":
      return i.ownerId ? [i.ownerId] : [];
    case "creator":
      return i.creatorId ? [i.creatorId] : [];
    case "team":
      return f.teamIds;
    case "label":
      return i.labelIds;
    case "health":
      return f.health ? [f.health] : [];
  }
}

function dateValue(f: InitiativeFacts, field: DateField): string | null {
  const i = f.initiative;
  switch (field) {
    case "targetDate":
      return i.targetDate;
    case "createdAt":
      return i.createdAt;
    case "updatedAt":
      return i.updatedAt;
    case "completedAt":
      return i.completedAt;
  }
}

const DAY = 86_400_000;

function matchesCondition(c: Condition, f: InitiativeFacts, ctx: MatchContext): boolean {
  switch (c.kind) {
    case "set": {
      const have = setValues(f, c.field);
      const hit = c.values.some((v) =>
        v === NONE ? have.length === 0 : have.includes(v === ME ? ctx.viewerId : v),
      );
      return c.op === "is" ? hit : !hit;
    }
    case "date": {
      const value = dateValue(f, c.field);
      if (c.op === "empty" || c.op === "notEmpty") return (value === null) === (c.op === "empty");
      if (value === null) return false;
      if (c.op === "before" || c.op === "after") {
        const day = value.slice(0, 10);
        return c.op === "before" ? day < c.date : day > c.date;
      }
      // Calendar-day dates (target) compare as midnight UTC; timestamps compare exactly.
      const t = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
      const now = ctx.now.getTime();
      if (c.op === "inLast") return t <= now && t >= now - c.days * DAY;
      // "In the next N days" includes today, so a target of today still counts.
      return t >= now - DAY && t <= now + c.days * DAY;
    }
    case "text": {
      const needle = c.value.trim().toLowerCase();
      if (!needle) return true;
      const hay = `${f.initiative.name}\n${f.initiative.summary ?? ""}`.toLowerCase();
      return c.op === "contains" ? hay.includes(needle) : !hay.includes(needle);
    }
  }
}

export function matchesFilter(node: FilterNode, f: InitiativeFacts, ctx: MatchContext): boolean {
  if (node.kind !== "group") return matchesCondition(node, f, ctx);
  // An empty group filters nothing, whichever combinator it has.
  if (node.children.length === 0) return true;
  return node.combinator === "and"
    ? node.children.every((c) => matchesFilter(c, f, ctx))
    : node.children.some((c) => matchesFilter(c, f, ctx));
}

/* ---- editing helpers for the filter bar ---- */

export function conditionCount(node: FilterNode): number {
  return node.kind === "group" ? node.children.reduce((n, c) => n + conditionCount(c), 0) : 1;
}

export const isEmptyFilter = (root: FilterGroup) => conditionCount(root) === 0;

/** The chips for the filter bar, or null when the tree needs the advanced builder to show. */
export function barConditions(root: FilterGroup): Condition[] | null {
  if (root.combinator === "or" && root.children.length > 1) return null;
  const out: Condition[] = [];
  for (const c of root.children) {
    if (c.kind === "group") return null;
    out.push(c);
  }
  return out;
}

/** The root as a top-level AND, wrapping it first when it's an OR of several things. */
function asAnd(root: FilterGroup): FilterGroup {
  if (root.combinator === "and" || root.children.length <= 1) return { ...root, combinator: "and" };
  return { kind: "group", combinator: "and", children: [root] };
}

/** Adds or removes one value of an `is` condition on `field` (the filter menu's checkboxes). */
export function toggleSetValue(root: FilterGroup, field: SetField, value: string): FilterGroup {
  const base = asAnd(root);
  const at = base.children.findIndex((c) => c.kind === "set" && c.field === field && c.op === "is");
  if (at < 0)
    return {
      ...base,
      children: [...base.children, { kind: "set", field, op: "is", values: [value] }],
    };
  const current = base.children[at] as SetCondition;
  const values = current.values.includes(value)
    ? current.values.filter((v) => v !== value)
    : [...current.values, value];
  return replaceCondition(base, at, values.length ? { ...current, values } : null);
}

/** Adds a condition at the top level. */
export function addCondition(root: FilterGroup, condition: Condition): FilterGroup {
  const base = asAnd(root);
  return { ...base, children: [...base.children, condition] };
}

/** Replaces (or, with null, removes) the top-level child at `index`. */
export function replaceCondition(
  root: FilterGroup,
  index: number,
  next: FilterNode | null,
): FilterGroup {
  const children = [...root.children];
  if (next) children[index] = next;
  else children.splice(index, 1);
  return { ...root, children };
}

/** The values picked for `field` in the top-level `is` condition (for menu checkmarks). */
export function selectedValues(root: FilterGroup, field: SetField): string[] {
  for (const c of root.children)
    if (c.kind === "set" && c.field === field && c.op === "is") return c.values;
  return [];
}

/**
 * Drops what isn't finished yet: set conditions with no values, empty text searches, and
 * groups left empty by that. The advanced builder applies its draft through this.
 */
export function pruneFilter(root: FilterGroup): FilterGroup {
  const prune = (node: FilterNode): FilterNode | null => {
    if (node.kind === "set") return node.values.length ? node : null;
    if (node.kind === "text") return node.value.trim() ? node : null;
    if (node.kind === "date") return node;
    const children = node.children.map(prune).filter((c): c is FilterNode => c !== null);
    return children.length ? { ...node, children } : null;
  };
  const pruned = prune(root);
  return pruned && pruned.kind === "group"
    ? pruned
    : pruned
      ? { kind: "group", combinator: "and", children: [pruned] }
      : EMPTY_FILTER;
}
