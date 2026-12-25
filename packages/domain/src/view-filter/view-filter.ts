/**
 * The filter of a list or saved view (Batch 6, V1): a tree of AND/OR groups over three kinds of
 * condition. Set conditions match a field's values ("is any of", "is none of"), date conditions a
 * timestamp or calendar day, text conditions the title. One shape serves issues, projects and
 * initiatives: each kind names its own fields, and the caller says how to read them off an item.
 * The browser runs it over its replica; the server runs the same function for view notifications.
 *
 * `"me"` in a set condition stands for whoever is looking, so a shared view works for everyone;
 * `"none"` matches an unset field.
 */
import { z } from "zod";

export const ISSUE_SET_FIELDS = [
  "status",
  "statusType",
  "assignee",
  "creator",
  "priority",
  "label",
  "project",
  "cycle",
  "milestone",
  "team",
  "parent",
  "estimate",
  "subscriber",
] as const;
export const ISSUE_DATE_FIELDS = [
  "createdAt",
  "updatedAt",
  "startedAt",
  "completedAt",
  "canceledAt",
  "dueDate",
] as const;

export const PROJECT_SET_FIELDS = [
  "status",
  "priority",
  "lead",
  "member",
  "creator",
  "team",
  "initiative",
  "label",
  "health",
] as const;
export const PROJECT_DATE_FIELDS = [
  "startDate",
  "targetDate",
  "createdAt",
  "updatedAt",
  "completedAt",
] as const;

export const INITIATIVE_SET_FIELDS = [
  "status",
  "priority",
  "owner",
  "creator",
  "team",
  "label",
  "health",
] as const;
export const INITIATIVE_DATE_FIELDS = [
  "targetDate",
  "createdAt",
  "updatedAt",
  "completedAt",
] as const;

export const VIEW_KINDS = ["issue", "project", "initiative"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export const VIEW_FIELDS = {
  issue: { set: ISSUE_SET_FIELDS, date: ISSUE_DATE_FIELDS },
  project: { set: PROJECT_SET_FIELDS, date: PROJECT_DATE_FIELDS },
  initiative: { set: INITIATIVE_SET_FIELDS, date: INITIATIVE_DATE_FIELDS },
} as const;

export const FILTER_ME = "me";
export const FILTER_NONE = "none";

export type ViewSetCondition<F extends string = string> = {
  kind: "set";
  field: F;
  /** `is`: has any of the values. `isNot`: has none of them. */
  op: "is" | "isNot";
  values: string[];
};

type DateBase<F extends string> = { kind: "date"; field: F };
export type ViewDateCondition<F extends string = string> =
  | (DateBase<F> & { op: "before"; date: string })
  | (DateBase<F> & { op: "after"; date: string })
  | (DateBase<F> & { op: "inLast"; days: number })
  | (DateBase<F> & { op: "inNext"; days: number })
  /** Today or Yesterday, which move with the calendar (in the view's time zone). */
  | (DateBase<F> & { op: "on"; day: "today" | "yesterday" })
  | (DateBase<F> & { op: "empty" })
  | (DateBase<F> & { op: "notEmpty" });

export type ViewTextCondition = { kind: "text"; op: "contains" | "notContains"; value: string };

export type ViewCondition<S extends string = string, D extends string = string> =
  ViewSetCondition<S> | ViewDateCondition<D> | ViewTextCondition;
export type ViewFilterGroup<S extends string = string, D extends string = string> = {
  kind: "group";
  combinator: "and" | "or";
  children: ViewFilterNode<S, D>[];
};
export type ViewFilterNode<S extends string = string, D extends string = string> =
  ViewCondition<S, D> | ViewFilterGroup<S, D>;

export const EMPTY_VIEW_FILTER: ViewFilterGroup<never, never> = {
  kind: "group",
  combinator: "and",
  children: [],
};

/* ---- validation ---- */

/** Most conditions or values one filter may hold, so a stored or posted filter stays small. */
export const MAX_FILTER_CHILDREN = 50;
export const MAX_FILTER_SET_VALUES = 200;
const MAX_DEPTH = 4;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function conditionSchemaFor<S extends string, D extends string>(
  set: readonly [S, ...S[]],
  date: readonly [D, ...D[]],
): z.ZodType<ViewCondition<S, D>> {
  return z.union([
    z.object({
      kind: z.literal("set"),
      field: z.enum(set),
      op: z.enum(["is", "isNot"]),
      values: z.array(z.string().min(1).max(64)).max(MAX_FILTER_SET_VALUES),
    }),
    z.object({
      kind: z.literal("date"),
      field: z.enum(date),
      op: z.enum(["before", "after"]),
      date: isoDay,
    }),
    z.object({
      kind: z.literal("date"),
      field: z.enum(date),
      op: z.enum(["inLast", "inNext"]),
      days: z.number().int().min(1).max(3650),
    }),
    z.object({
      kind: z.literal("date"),
      field: z.enum(date),
      op: z.literal("on"),
      day: z.enum(["today", "yesterday"]),
    }),
    z.object({ kind: z.literal("date"), field: z.enum(date), op: z.enum(["empty", "notEmpty"]) }),
    z.object({
      kind: z.literal("text"),
      op: z.enum(["contains", "notContains"]),
      value: z.string().max(200),
    }),
  ]) as unknown as z.ZodType<ViewCondition<S, D>>;
}

function depthOf(node: ViewFilterNode): number {
  return node.kind === "group" ? 1 + Math.max(0, ...node.children.map(depthOf)) : 0;
}

/** The schema of one kind's filters: its fields only, at most four groups deep. */
export function viewFilterSchema<K extends ViewKind>(kind: K) {
  type S = (typeof VIEW_FIELDS)[K]["set"][number];
  type D = (typeof VIEW_FIELDS)[K]["date"][number];
  const fields = VIEW_FIELDS[kind];
  const condition = conditionSchemaFor(
    fields.set as unknown as readonly [S, ...S[]],
    fields.date as unknown as readonly [D, ...D[]],
  );
  const group: z.ZodType<ViewFilterGroup<S, D>> = z.lazy(() =>
    z.object({
      kind: z.literal("group"),
      combinator: z.enum(["and", "or"]),
      children: z.array(z.union([condition, group])).max(MAX_FILTER_CHILDREN),
    }),
  ) as unknown as z.ZodType<ViewFilterGroup<S, D>>;
  return group.refine((g) => depthOf(g) <= MAX_DEPTH, "Filters nest at most four groups deep");
}

export type IssueViewFilter = ViewFilterGroup<
  (typeof ISSUE_SET_FIELDS)[number],
  (typeof ISSUE_DATE_FIELDS)[number]
>;
export type ProjectViewFilter = ViewFilterGroup<
  (typeof PROJECT_SET_FIELDS)[number],
  (typeof PROJECT_DATE_FIELDS)[number]
>;
export type InitiativeViewFilter = ViewFilterGroup<
  (typeof INITIATIVE_SET_FIELDS)[number],
  (typeof INITIATIVE_DATE_FIELDS)[number]
>;

/* ---- matching ---- */

/** How to read an item: its values for a set field, its date for a date field, its text. */
export type ViewFilterFacts<S extends string = string, D extends string = string> = {
  set: (field: S) => readonly string[];
  date: (field: D) => string | null;
  text: () => string;
};

export type ViewFilterContext = {
  viewerId: string;
  now: Date;
  /** Calendar days (Today, Yesterday, plain dates) in this zone; the viewer's by default. */
  timeZone?: string;
};

const DAY = 86_400_000;

/** `YYYY-MM-DD` of an instant in a time zone. */
function dayIn(instant: number, timeZone: string | undefined): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The calendar day of a stored value: date-only values are already days; timestamps convert. */
function dayOf(value: string, timeZone: string | undefined): string {
  return value.length === 10 ? value : dayIn(Date.parse(value), timeZone);
}

function matchesCondition<S extends string, D extends string>(
  c: ViewCondition<S, D>,
  f: ViewFilterFacts<S, D>,
  ctx: ViewFilterContext,
): boolean {
  switch (c.kind) {
    case "set": {
      const have = f.set(c.field);
      const hit = c.values.some((v) =>
        v === FILTER_NONE ? have.length === 0 : have.includes(v === FILTER_ME ? ctx.viewerId : v),
      );
      return c.op === "is" ? hit : !hit;
    }
    case "date": {
      const value = f.date(c.field);
      if (c.op === "empty" || c.op === "notEmpty") return (value === null) === (c.op === "empty");
      if (value === null) return false;
      const now = ctx.now.getTime();
      switch (c.op) {
        case "before":
          return dayOf(value, ctx.timeZone) < c.date;
        case "after":
          return dayOf(value, ctx.timeZone) > c.date;
        case "on": {
          const target = dayIn(c.day === "today" ? now : now - DAY, ctx.timeZone);
          return dayOf(value, ctx.timeZone) === target;
        }
        default: {
          // Calendar-day dates compare as midnight UTC; timestamps compare exactly.
          const t = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
          if (c.op === "inLast") return t <= now && t >= now - c.days * DAY;
          // "In the next N days" includes today, so something due today still counts.
          return t >= now - DAY && t <= now + c.days * DAY;
        }
      }
    }
    case "text": {
      const needle = c.value.trim().toLowerCase();
      if (!needle) return true;
      const hay = f.text().toLowerCase();
      return c.op === "contains" ? hay.includes(needle) : !hay.includes(needle);
    }
  }
}

export function matchesViewFilter<S extends string, D extends string>(
  node: ViewFilterNode<S, D>,
  facts: ViewFilterFacts<S, D>,
  ctx: ViewFilterContext,
): boolean {
  if (node.kind !== "group") return matchesCondition(node, facts, ctx);
  // An empty group filters nothing, whichever combinator it has.
  if (node.children.length === 0) return true;
  return node.combinator === "and"
    ? node.children.every((c) => matchesViewFilter(c, facts, ctx))
    : node.children.some((c) => matchesViewFilter(c, facts, ctx));
}

/* ---- editing helpers for filter bars ---- */

export function conditionCount(node: ViewFilterNode): number {
  return node.kind === "group" ? node.children.reduce((n, c) => n + conditionCount(c), 0) : 1;
}

export const isEmptyViewFilter = (root: ViewFilterGroup) => conditionCount(root) === 0;

/** The chips for a filter bar, or null when the tree needs the advanced builder to show. */
export function barConditions<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
): ViewCondition<S, D>[] | null {
  if (root.combinator === "or" && root.children.length > 1) return null;
  const out: ViewCondition<S, D>[] = [];
  for (const c of root.children) {
    if (c.kind === "group") return null;
    out.push(c);
  }
  return out;
}

/** The root as a top-level AND, wrapping it first when it's an OR of several things. */
function asAnd<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
): ViewFilterGroup<S, D> {
  if (root.combinator === "and" || root.children.length <= 1) return { ...root, combinator: "and" };
  return { kind: "group", combinator: "and", children: [root] };
}

/** Adds or removes one value of an `is` condition on `field` (a filter menu's checkboxes). */
export function toggleSetValue<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
  field: S,
  value: string,
): ViewFilterGroup<S, D> {
  const base = asAnd(root);
  const at = base.children.findIndex((c) => c.kind === "set" && c.field === field && c.op === "is");
  if (at < 0)
    return {
      ...base,
      children: [...base.children, { kind: "set", field, op: "is", values: [value] }],
    };
  const current = base.children[at] as ViewSetCondition<S>;
  const values = current.values.includes(value)
    ? current.values.filter((v) => v !== value)
    : [...current.values, value];
  return replaceCondition(base, at, values.length ? { ...current, values } : null);
}

/** Adds a condition at the top level. */
export function addCondition<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
  condition: ViewCondition<S, D>,
): ViewFilterGroup<S, D> {
  const base = asAnd(root);
  return { ...base, children: [...base.children, condition] };
}

/** Replaces (or, with null, removes) the top-level child at `index`. */
export function replaceCondition<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
  index: number,
  next: ViewFilterNode<S, D> | null,
): ViewFilterGroup<S, D> {
  const children = [...root.children];
  if (next) children[index] = next;
  else children.splice(index, 1);
  return { ...root, children };
}

/** The values picked for `field` in the top-level `is` condition (for menu checkmarks). */
export function selectedValues<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
  field: S,
): string[] {
  for (const c of root.children)
    if (c.kind === "set" && c.field === field && c.op === "is") return c.values;
  return [];
}

/**
 * Drops what isn't finished yet: set conditions with no values, empty text searches, and
 * groups left empty by that. An advanced builder applies its draft through this.
 */
export function pruneViewFilter<S extends string, D extends string>(
  root: ViewFilterGroup<S, D>,
): ViewFilterGroup<S, D> {
  const prune = (node: ViewFilterNode<S, D>): ViewFilterNode<S, D> | null => {
    if (node.kind === "set") return node.values.length ? node : null;
    if (node.kind === "text") return node.value.trim() ? node : null;
    if (node.kind === "date") return node;
    const children = node.children.map(prune).filter((c): c is ViewFilterNode<S, D> => c !== null);
    return children.length ? { ...node, children } : null;
  };
  const pruned = prune(root);
  if (!pruned) return { kind: "group", combinator: "and", children: [] };
  return pruned.kind === "group"
    ? pruned
    : { kind: "group", combinator: "and", children: [pruned] };
}

/**
 * Freezes "me" to a concrete person, for filters that must mean the same to everyone who reads
 * them (dashboards, D34).
 */
export function freezeMe<S extends string, D extends string>(
  node: ViewFilterNode<S, D>,
  viewerId: string,
): ViewFilterNode<S, D> {
  if (node.kind === "group")
    return { ...node, children: node.children.map((c) => freezeMe(c, viewerId)) };
  if (node.kind !== "set") return node;
  return { ...node, values: node.values.map((v) => (v === FILTER_ME ? viewerId : v)) };
}
