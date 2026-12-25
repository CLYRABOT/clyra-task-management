import { z } from "zod";
import { emojiSchema, prioritySchema } from "../issue/index.ts";
import {
  type DateResolution,
  type ProjectHealth,
  plannedDateSchema,
  projectColorSchema,
  projectHealthSchema,
  projectIconSchema,
} from "../project/index.ts";
import { docBodySchema } from "../shared/doc.ts";

/**
 * Initiatives group projects around a company goal. One can sit under several parent
 * initiatives (sub-initiatives), up to MAX_INITIATIVE_DEPTH levels, and a project can serve
 * several initiatives. Every workspace member sees them except guests.
 */
export const INITIATIVE_STATUSES = [
  { id: "proposed", label: "Proposed" },
  { id: "planned", label: "Planned" },
  { id: "active", label: "Active" },
  { id: "completed", label: "Completed" },
  { id: "canceled", label: "Canceled" },
] as const;
export type InitiativeStatus = (typeof INITIATIVE_STATUSES)[number]["id"];
export const initiativeStatusSchema = z.enum(
  INITIATIVE_STATUSES.map((s) => s.id) as [InitiativeStatus],
);

/** Levels in one chain of nested initiatives, the top one included. */
export const MAX_INITIATIVE_DEPTH = 5;
/** Most projects or parents one request links; guards against runaway requests. */
const MAX_LINKS = 100;
const ids = z.array(z.uuid()).max(MAX_LINKS);

export const initiativeNameSchema = z
  .string()
  .trim()
  .min(1, "Give the initiative a name")
  .max(80, "Keep it under 80 characters");

export const createInitiativeSchema = z.object({
  id: z.uuid(),
  name: initiativeNameSchema,
  summary: z.string().trim().max(255, "Keep it under 255 characters").nullish(),
  icon: projectIconSchema.nullish(),
  color: projectColorSchema.nullish(),
  status: initiativeStatusSchema.default("planned"),
  priority: prioritySchema.default(0),
  ownerId: z.uuid().nullish(),
  targetDate: plannedDateSchema.nullish(),
  /** A rich text document (Tiptap JSON); checked against the editor schema on the server. */
  description: docBodySchema.nullish(),
  /** Created as a sub-initiative of these. */
  parentIds: ids.default([]),
  projectIds: ids.default([]),
  /** Project labels (initiatives share the workspace's project labels). */
  labelIds: ids.default([]),
});
export type CreateInitiativeInput = z.input<typeof createInitiativeSchema>;

export const updateInitiativeSchema = z
  .object({
    name: initiativeNameSchema,
    summary: z.string().trim().max(255, "Keep it under 255 characters").nullable(),
    icon: projectIconSchema.nullable(),
    color: projectColorSchema.nullable(),
    status: initiativeStatusSchema,
    priority: prioritySchema,
    ownerId: z.uuid().nullable(),
    targetDate: plannedDateSchema.nullable(),
    sortOrder: z.number().finite(),
    /** Replaces the initiative's labels. */
    labelIds: ids,
  })
  .partial();
export type UpdateInitiativeInput = z.input<typeof updateInitiativeSchema>;

/** "`initiativeId` is a sub-initiative of `parentId`". */
export const initiativeParentSchema = z.object({
  id: z.uuid(),
  initiativeId: z.uuid(),
  parentId: z.uuid(),
});
export type InitiativeParentInput = z.infer<typeof initiativeParentSchema>;

/** "`projectId` contributes to `initiativeId`". */
export const initiativeProjectSchema = z.object({
  id: z.uuid(),
  initiativeId: z.uuid(),
  projectId: z.uuid(),
});
export type InitiativeProjectInput = z.infer<typeof initiativeProjectSchema>;

export type SyncedInitiative = {
  id: string;
  workspaceId: string;
  /** Shown as I-<number>; counts up per workspace. */
  number: number;
  name: string;
  summary: string | null;
  /** Markdown copy of the description (the rich document is the source of truth). */
  description: string | null;
  icon: string | null;
  color: string | null;
  status: InitiativeStatus;
  priority: number;
  ownerId: string | null;
  creatorId: string | null;
  /** Project label ids, sorted. */
  labelIds: string[];
  targetDate: string | null;
  targetDateResolution: DateResolution | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
};

export type SyncedInitiativeParent = {
  id: string;
  workspaceId: string;
  initiativeId: string;
  parentId: string;
};

export type SyncedInitiativeProject = {
  id: string;
  workspaceId: string;
  initiativeId: string;
  projectId: string;
};

/* ---- Initiative updates: a health and a write-up; the latest one is the initiative's health. ---- */

export const initiativeUpdateCreateSchema = z.object({
  id: z.uuid(),
  initiativeId: z.uuid(),
  health: projectHealthSchema,
  body: docBodySchema,
});
export type InitiativeUpdateCreateInput = z.input<typeof initiativeUpdateCreateSchema>;

export const initiativeUpdateEditSchema = z
  .object({ health: projectHealthSchema.optional(), body: docBodySchema.optional() })
  .refine((v) => v.health !== undefined || v.body !== undefined, "Nothing to change");
export type InitiativeUpdateEditInput = z.input<typeof initiativeUpdateEditSchema>;

export const initiativeUpdateReactionSchema = z.object({
  id: z.uuid(),
  updateId: z.uuid(),
  emoji: emojiSchema,
});
export type InitiativeUpdateReactionInput = z.infer<typeof initiativeUpdateReactionSchema>;

export type SyncedInitiativeUpdate = {
  id: string;
  workspaceId: string;
  initiativeId: string;
  userId: string;
  health: ProjectHealth;
  body: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
};

export type SyncedInitiativeUpdateReaction = {
  id: string;
  workspaceId: string;
  initiativeId: string;
  updateId: string;
  userId: string;
  emoji: string;
  createdAt: string;
};

export const initiativeIdentifier = (number: number) => `I-${number}`;

/* ---- The nesting graph (pure: the server enforces it, the browser uses it to offer choices). ---- */

type Edge = { initiativeId: string; parentId: string };

export type InitiativeGraph = {
  parents: Map<string, string[]>;
  children: Map<string, string[]>;
};

export function initiativeGraph(edges: readonly Edge[]): InitiativeGraph {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const e of edges) {
    parents.set(e.initiativeId, [...(parents.get(e.initiativeId) ?? []), e.parentId]);
    children.set(e.parentId, [...(children.get(e.parentId) ?? []), e.initiativeId]);
  }
  return { parents, children };
}

/** Everything nested under `id`, at any depth, each once (not `id` itself). */
export function initiativeDescendants(graph: InitiativeGraph, id: string): Set<string> {
  const seen = new Set<string>();
  const walk = (at: string) => {
    for (const c of graph.children.get(at) ?? []) {
      if (seen.has(c) || c === id) continue;
      seen.add(c);
      walk(c);
    }
  };
  walk(id);
  return seen;
}

/** Levels from the highest top initiative down to `id`, `id` included (a top one is 1). */
function levelsAbove(graph: InitiativeGraph, id: string, seen = new Set<string>()): number {
  if (seen.has(id)) return 1;
  seen.add(id);
  const ups = graph.parents.get(id) ?? [];
  const best = ups.reduce((m, p) => Math.max(m, levelsAbove(graph, p, seen)), 0);
  seen.delete(id);
  return best + 1;
}

/** Levels from `id` down to its deepest sub-initiative, `id` included (a leaf is 1). */
function levelsBelow(graph: InitiativeGraph, id: string, seen = new Set<string>()): number {
  if (seen.has(id)) return 1;
  seen.add(id);
  const downs = graph.children.get(id) ?? [];
  const best = downs.reduce((m, c) => Math.max(m, levelsBelow(graph, c, seen)), 0);
  seen.delete(id);
  return best + 1;
}

/**
 * Why `childId` can't go under `parentId`, or null when it can: not itself, not one of its own
 * sub-initiatives (a loop), not twice, and no chain deeper than MAX_INITIATIVE_DEPTH.
 */
export function nestingProblem(
  graph: InitiativeGraph,
  childId: string,
  parentId: string,
): string | null {
  if (childId === parentId) return "An initiative can't be its own sub-initiative";
  if ((graph.parents.get(childId) ?? []).includes(parentId)) return "It's already nested there";
  if (initiativeDescendants(graph, childId).has(parentId))
    return "That would nest an initiative inside itself";
  if (levelsAbove(graph, parentId) + levelsBelow(graph, childId) > MAX_INITIATIVE_DEPTH)
    return `Initiatives nest at most ${MAX_INITIATIVE_DEPTH} levels deep`;
  return null;
}

/**
 * The projects an initiative covers: its own, plus (unless `directOnly`) those of every
 * sub-initiative at any depth, each project once.
 */
export function initiativeProjectIds(
  graph: InitiativeGraph,
  links: readonly { initiativeId: string; projectId: string }[],
  id: string,
  directOnly = false,
): Set<string> {
  const scope = directOnly ? new Set([id]) : new Set([id, ...initiativeDescendants(graph, id)]);
  return new Set(links.filter((l) => scope.has(l.initiativeId)).map((l) => l.projectId));
}
