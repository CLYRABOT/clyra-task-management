/**
 * The issue filter AST (design §5.7, "views are local queries"): one serializable shape that the
 * browser evaluates over its replica and the server can compile to SQL, so both agree. The team
 * pages (Issues, Active, Backlog) are written in it (Batch 3 T15); saved views (M3) reuse it.
 */
import { z } from "zod";
import { WORKFLOW_STATE_TYPES, type WorkflowStateType } from "../issue/index.ts";

export const FILTER_FIELDS = [
  "state.type",
  "state.id",
  "assignee.id",
  "priority",
  "label.id",
  "archived",
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** `in`/`nin` take a list; `eq` one value. A null in an assignee list matches "unassigned". */
export type FilterCondition =
  | { field: "state.type"; op: "in" | "nin"; value: WorkflowStateType[] }
  | { field: "state.id" | "label.id"; op: "in" | "nin"; value: string[] }
  | { field: "assignee.id"; op: "in" | "nin"; value: (string | null)[] }
  | { field: "priority"; op: "in" | "nin"; value: number[] }
  | { field: "archived"; op: "eq"; value: boolean };

export type FilterNode = { and: FilterNode[] } | { or: FilterNode[] } | FilterCondition;

const listOp = z.enum(["in", "nin"]);
/** Most values one condition lists; keeps a stored or posted filter small. */
export const MAX_FILTER_VALUES = 100;
const conditionSchema = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("state.type"),
    op: listOp,
    value: z.array(z.enum(WORKFLOW_STATE_TYPES)).max(MAX_FILTER_VALUES),
  }),
  z.object({
    field: z.literal("state.id"),
    op: listOp,
    value: z.array(z.uuid()).max(MAX_FILTER_VALUES),
  }),
  z.object({
    field: z.literal("label.id"),
    op: listOp,
    value: z.array(z.uuid()).max(MAX_FILTER_VALUES),
  }),
  z.object({
    field: z.literal("assignee.id"),
    op: listOp,
    value: z.array(z.uuid().nullable()).max(MAX_FILTER_VALUES),
  }),
  z.object({
    field: z.literal("priority"),
    op: listOp,
    value: z.array(z.number().int().min(0).max(4)).max(MAX_FILTER_VALUES),
  }),
  z.object({ field: z.literal("archived"), op: z.literal("eq"), value: z.boolean() }),
]);

export const filterSchema: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([
    z.object({ and: z.array(filterSchema).max(50) }),
    z.object({ or: z.array(filterSchema).max(50) }),
    conditionSchema,
  ]),
);

/** What the evaluator needs to know about an issue. */
export type FilterFacts = {
  stateType: WorkflowStateType;
  stateId: string;
  assigneeId: string | null;
  priority: number;
  labelIds: readonly string[];
  /** The replica holds no archived issues, so the browser can leave it out. */
  archived?: boolean;
};

const has = <T>(list: readonly T[], x: T) => list.includes(x);

export function evaluateFilter(node: FilterNode, issue: FilterFacts): boolean {
  if ("and" in node) return node.and.every((n) => evaluateFilter(n, issue));
  if ("or" in node) return node.or.some((n) => evaluateFilter(n, issue));
  switch (node.field) {
    case "archived":
      return (issue.archived ?? false) === node.value;
    case "label.id": {
      const any = node.value.some((l) => issue.labelIds.includes(l));
      return node.op === "in" ? any : !any;
    }
    default: {
      const value =
        node.field === "state.type"
          ? issue.stateType
          : node.field === "state.id"
            ? issue.stateId
            : node.field === "assignee.id"
              ? issue.assigneeId
              : issue.priority;
      const hit = has(node.value as readonly unknown[], value);
      return node.op === "in" ? hit : !hit;
    }
  }
}

export const TEAM_VIEWS = ["all", "active", "backlog"] as const;
export type TeamView = (typeof TEAM_VIEWS)[number];

const notArchived: FilterCondition = { field: "archived", op: "eq", value: false };

/**
 * A team's default pages. Deleted issues are never matched anywhere (they're gone from every
 * surface), so only archiving needs saying. Every backlog-type status counts as backlog, so a team
 * can keep an "Icebox" next to "Backlog".
 */
export const DEFAULT_TEAM_VIEWS: Record<TeamView, { label: string; filter: FilterNode }> = {
  all: { label: "All issues", filter: { and: [notArchived] } },
  active: {
    label: "Active",
    filter: {
      and: [notArchived, { field: "state.type", op: "in", value: ["unstarted", "started"] }],
    },
  },
  backlog: {
    label: "Backlog",
    filter: { and: [notArchived, { field: "state.type", op: "in", value: ["backlog"] }] },
  },
};

/**
 * The status types a filter is limited to by a top-level `state.type in` condition, or undefined
 * when it allows any. Boards use it for their columns; the replica uses it to pre-filter.
 */
export function stateTypesOf(node: FilterNode): WorkflowStateType[] | undefined {
  const parts = "and" in node ? node.and : [node];
  for (const p of parts)
    if (!("and" in p) && !("or" in p) && p.field === "state.type" && p.op === "in")
      return [...p.value];
  return undefined;
}
