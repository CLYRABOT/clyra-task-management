import { schema } from "@clyra/db";
import {
  type CreateInitiativeInput,
  createInitiativeSchema,
  type InitiativeGraph,
  type InitiativeParentInput,
  type InitiativeProjectInput,
  type InitiativeStatus,
  initiativeGraph,
  initiativeParentSchema,
  initiativeProjectSchema,
  nestingProblem,
  newId,
  type UpdateInitiativeInput,
  updateInitiativeSchema,
} from "@clyra/domain";
import {
  isEmptyDoc,
  jsonToMarkdown,
  jsonToYUpdate,
  parseDocJSON,
  richDocName,
} from "@clyra/richtext";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { isUniqueViolation } from "./access.ts";
import { autoSubscribe } from "./auto-subscribe.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import {
  MODELS,
  toSyncedInitiative,
  toSyncedInitiativeParent,
  toSyncedInitiativeProject,
} from "./models.ts";
import { type Actor, authorize, loadActor } from "./policy.ts";
import { lockProject, requireProjectLabels } from "./projects.ts";
import { appendSyncActions, groups, type PendingAction } from "./sync.ts";
import { parse } from "./validate.ts";

/**
 * Initiatives (design §4): workspace-wide goals that group projects. Everyone in the workspace
 * except guests sees and edits them, so their rows sync to the members group (`wsm:`). Nesting is
 * a graph (several parents allowed) kept loop-free and at most five levels deep; every change to
 * it holds the workspace's initiative-graph lock, so two concurrent links can't form a loop.
 */

type InitiativeRow = typeof schema.initiative.$inferSelect;

const membersOf = (workspaceId: string) => [groups.members(workspaceId)];

const nameTaken = (e: unknown): never => {
  if (isUniqueViolation(e, "initiative_workspace_name_uq"))
    throw new CommandError("conflict", "An initiative with this name already exists", "name");
  if (isUniqueViolation(e, "initiative_pkey"))
    throw new CommandError("conflict", "This initiative already exists", "id");
  throw e;
};

async function lockInitiativeGraph(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`initiative-graph:${workspaceId}`}, 0))`,
  );
}

/** A live initiative of this workspace, row-locked; missing and deleted look the same. */
export async function lockInitiative(
  tx: Tx,
  workspaceId: string,
  id: string,
  mode: "update" | "share" = "update",
): Promise<InitiativeRow> {
  const [row] = await tx
    .select()
    .from(schema.initiative)
    .where(
      and(
        eq(schema.initiative.id, id),
        eq(schema.initiative.workspaceId, workspaceId),
        isNull(schema.initiative.deletedAt),
      ),
    )
    .for(mode);
  if (!row) throw new CommandError("not_found", "Initiative not found");
  return row;
}

/** An initiative's label ids, sorted. */
async function labelIdsOf(tx: Tx, initiativeId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: schema.initiativeLabelLink.labelId })
    .from(schema.initiativeLabelLink)
    .where(eq(schema.initiativeLabelLink.initiativeId, initiativeId));
  return rows.map((r) => r.id).sort();
}

/** Replaces an initiative's labels with `next` (both sorted). */
async function setLabels(tx: Tx, initiative: InitiativeRow, prev: string[], next: string[]) {
  const add = next.filter((id) => !prev.includes(id));
  const remove = prev.filter((id) => !next.includes(id));
  if (remove.length)
    await tx
      .delete(schema.initiativeLabelLink)
      .where(
        and(
          eq(schema.initiativeLabelLink.initiativeId, initiative.id),
          inArray(schema.initiativeLabelLink.labelId, remove),
        ),
      );
  if (add.length)
    await tx.insert(schema.initiativeLabelLink).values(
      add.map((labelId) => ({
        initiativeId: initiative.id,
        labelId,
        workspaceId: initiative.workspaceId,
      })),
    );
}

async function loadGraph(tx: Tx, workspaceId: string): Promise<InitiativeGraph> {
  const edges = await tx
    .select({
      initiativeId: schema.initiativeParent.initiativeId,
      parentId: schema.initiativeParent.parentId,
    })
    .from(schema.initiativeParent)
    .where(eq(schema.initiativeParent.workspaceId, workspaceId));
  return initiativeGraph(edges);
}

/** The owner must be a member of the workspace (guests can't see initiatives). */
async function requireOwner(tx: Tx, workspaceId: string, ownerId: string) {
  const [m] = await tx
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.workspaceId, workspaceId),
        eq(schema.member.principalId, ownerId),
        eq(schema.member.status, "active"),
      ),
    );
  if (!m || m.role === "guest")
    throw new CommandError("validation", "Pick an owner from this workspace", "ownerId");
}

/** Work starts at Active; Completed and Canceled stamp when it ended. */
function statusTimestamps(prev: InitiativeRow | null, status: InitiativeStatus, now: Date) {
  const started = status === "active" || status === "completed";
  return {
    startedAt: started ? (prev?.startedAt ?? now) : (prev?.startedAt ?? null),
    completedAt: status === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: status === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

/** Links `childId` under `parentId` after checking the graph; updates `graph` to match. */
async function insertParent(
  tx: Tx,
  workspaceId: string,
  graph: InitiativeGraph,
  link: { id: string; initiativeId: string; parentId: string },
  field: string,
) {
  const problem = nestingProblem(graph, link.initiativeId, link.parentId);
  if (problem) throw new CommandError("validation", problem, field);
  const [row] = await tx
    .insert(schema.initiativeParent)
    .values({ ...link, workspaceId })
    .returning();
  if (!row) throw new Error("insert failed");
  graph.parents.set(link.initiativeId, [
    ...(graph.parents.get(link.initiativeId) ?? []),
    link.parentId,
  ]);
  graph.children.set(link.parentId, [
    ...(graph.children.get(link.parentId) ?? []),
    link.initiativeId,
  ]);
  return row;
}

/** Links a project the actor can see; a deleted or invisible one reads as missing. */
async function insertProject(
  tx: Tx,
  actor: Actor,
  link: { id: string; initiativeId: string; projectId: string },
  field: string,
) {
  try {
    await lockProject(tx, actor, link.projectId, "share");
  } catch (e) {
    if (e instanceof CommandError && e.code === "not_found")
      throw new CommandError("validation", "That project wasn't found", field);
    throw e;
  }
  const [row] = await tx
    .insert(schema.initiativeProject)
    .values({ ...link, workspaceId: actor.workspaceId })
    .returning();
  if (!row) throw new Error("insert failed");
  return row;
}

export async function createInitiative(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateInitiativeInput,
) {
  const data = parse(createInitiativeSchema, input);
  let doc = null;
  if (data.description) {
    try {
      doc = parseDocJSON(data.description);
    } catch {
      throw new CommandError("validation", "This description can't be saved", "description");
    }
    if (isEmptyDoc(doc)) doc = null;
  }
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      authorize(actor, "initiative.write");
      await lockInitiativeGraph(tx, workspaceId);
      if (data.ownerId) await requireOwner(tx, workspaceId, data.ownerId);
      const labelIds = [...new Set(data.labelIds)].sort();
      await requireProjectLabels(tx, workspaceId, labelIds);

      const [seq] = await tx
        .update(schema.workspace)
        .set({ initiativeSeq: sql`${schema.workspace.initiativeSeq} + 1` })
        .where(eq(schema.workspace.id, workspaceId))
        .returning({ n: schema.workspace.initiativeSeq });
      if (!seq) throw new CommandError("not_found", "Workspace not found");
      const [top] = await tx
        .select({ min: sql<number | null>`min(${schema.initiative.sortOrder})` })
        .from(schema.initiative)
        .where(eq(schema.initiative.workspaceId, workspaceId));

      const now = new Date();
      const [initiative] = await tx
        .insert(schema.initiative)
        .values({
          id: data.id,
          workspaceId,
          number: seq.n,
          name: data.name,
          summary: data.summary || null,
          description: doc ? jsonToMarkdown(doc) : null,
          icon: data.icon ?? null,
          color: data.color ?? null,
          status: data.status,
          priority: data.priority,
          ownerId: data.ownerId ?? null,
          creatorId: ctx.principalId,
          targetDate: data.targetDate?.date ?? null,
          targetDateResolution: data.targetDate?.resolution ?? null,
          sortOrder: (top?.min ?? 1) - 1,
          ...statusTimestamps(null, data.status, now),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!initiative) throw new Error("insert failed");
      await setLabels(tx, initiative, [], labelIds);
      if (doc)
        await tx.insert(schema.richDoc).values({
          name: richDocName({ kind: "initiative", id: initiative.id, field: "description" }),
          workspaceId,
          state: jsonToYUpdate(doc),
        });

      const graph = await loadGraph(tx, workspaceId);
      const parents = [];
      for (const parentId of new Set(data.parentIds)) {
        await lockInitiative(tx, workspaceId, parentId, "share").catch(() => {
          throw new CommandError("validation", "That parent initiative wasn't found", "parentIds");
        });
        parents.push(
          await insertParent(
            tx,
            workspaceId,
            graph,
            { id: newId(), initiativeId: initiative.id, parentId },
            "parentIds",
          ),
        );
      }
      const projects = [];
      for (const projectId of new Set(data.projectIds))
        projects.push(
          await insertProject(
            tx,
            actor,
            { id: newId(), initiativeId: initiative.id, projectId },
            "projectIds",
          ),
        );

      const g = membersOf(workspaceId);
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiative,
            modelId: initiative.id,
            action: "I",
            syncGroups: g,
            data: toSyncedInitiative(initiative, labelIds),
          },
          ...(await autoSubscribe(
            tx,
            workspaceId,
            { kind: "initiative", initiativeId: initiative.id },
            [
              { userId: ctx.principalId, reason: "creator" },
              { userId: initiative.ownerId, reason: "lead" },
            ],
          )),
          ...parents.map((p) => ({
            model: MODELS.initiativeParent,
            modelId: p.id,
            action: "I" as const,
            syncGroups: g,
            data: toSyncedInitiativeParent(p),
          })),
          ...projects.map((p) => ({
            model: MODELS.initiativeProject,
            modelId: p.id,
            action: "I" as const,
            syncGroups: g,
            data: toSyncedInitiativeProject(p),
          })),
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedInitiative(initiative, labelIds);
    });
  } catch (e) {
    return nameTaken(e);
  }
}

export async function updateInitiative(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateInitiativeInput,
) {
  const data = parse(updateInitiativeSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      authorize(actor, "initiative.write");
      const prev = await lockInitiative(tx, workspaceId, id);
      if (data.ownerId) await requireOwner(tx, workspaceId, data.ownerId);
      const prevLabels = await labelIdsOf(tx, id);
      const labelIds = data.labelIds ? [...new Set(data.labelIds)].sort() : prevLabels;
      if (data.labelIds) await requireProjectLabels(tx, workspaceId, labelIds);
      const now = new Date();
      const set: Partial<InitiativeRow> = {};
      if (data.name !== undefined) set.name = data.name;
      if (data.summary !== undefined) set.summary = data.summary || null;
      if (data.icon !== undefined) set.icon = data.icon;
      if (data.color !== undefined) set.color = data.color;
      if (data.priority !== undefined) set.priority = data.priority;
      if (data.ownerId !== undefined) set.ownerId = data.ownerId;
      if (data.sortOrder !== undefined) set.sortOrder = data.sortOrder;
      if (data.targetDate !== undefined) {
        set.targetDate = data.targetDate?.date ?? null;
        set.targetDateResolution = data.targetDate?.resolution ?? null;
      }
      if (data.status !== undefined && data.status !== prev.status)
        Object.assign(set, { status: data.status }, statusTimestamps(prev, data.status, now));

      const synced = toSyncedInitiative({ ...prev, ...set }, labelIds);
      const before = toSyncedInitiative(prev, prevLabels);
      const changed = Object.fromEntries(
        Object.entries(synced).filter(
          ([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof typeof before]),
        ),
      );
      if (Object.keys(changed).length === 0) return before;
      if (changed.labelIds) await setLabels(tx, prev, prevLabels, labelIds);
      const [next] = await tx
        .update(schema.initiative)
        .set({ ...set, updatedAt: now })
        .where(eq(schema.initiative.id, id))
        .returning();
      if (!next) throw new Error("update failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiative,
            modelId: id,
            action: "U",
            syncGroups: membersOf(workspaceId),
            data: { ...changed, updatedAt: now.toISOString() },
          },
          ...(next.ownerId && next.ownerId !== prev.ownerId
            ? await autoSubscribe(tx, workspaceId, { kind: "initiative", initiativeId: id }, [
                { userId: next.ownerId, reason: "lead" },
              ])
            : []),
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedInitiative(next, labelIds);
    });
  } catch (e) {
    return nameTaken(e);
  }
}

/**
 * Deletes an initiative (soft, like projects). Its links go for good: its sub-initiatives stay
 * (under their other parents, or at the top) and its projects are untouched.
 */
export async function deleteInitiative(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    authorize(actor, "initiative.write");
    await lockInitiativeGraph(tx, workspaceId);
    await lockInitiative(tx, workspaceId, id);
    const now = new Date();
    await tx
      .update(schema.initiative)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.initiative.id, id));
    const parentLinks = await tx
      .delete(schema.initiativeParent)
      .where(
        or(eq(schema.initiativeParent.initiativeId, id), eq(schema.initiativeParent.parentId, id)),
      )
      .returning({ id: schema.initiativeParent.id });
    const projectLinks = await tx
      .delete(schema.initiativeProject)
      .where(eq(schema.initiativeProject.initiativeId, id))
      .returning({ id: schema.initiativeProject.id });
    // Updates stay in the database with the soft-deleted initiative, but leave every replica.
    const updates = await tx
      .select({ id: schema.initiativeUpdate.id })
      .from(schema.initiativeUpdate)
      .where(eq(schema.initiativeUpdate.initiativeId, id));
    const reactions = await tx
      .select({ id: schema.initiativeUpdateReaction.id })
      .from(schema.initiativeUpdateReaction)
      .where(eq(schema.initiativeUpdateReaction.initiativeId, id));
    const g = membersOf(workspaceId);
    const gone = (model: string, ids: { id: string }[]): PendingAction[] =>
      ids.map((r) => ({ model, modelId: r.id, action: "D", syncGroups: g }));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...gone(MODELS.initiativeParent, parentLinks),
        ...gone(MODELS.initiativeProject, projectLinks),
        ...gone(MODELS.initiativeUpdateReaction, reactions),
        ...gone(MODELS.initiativeUpdate, updates),
        { model: MODELS.initiative, modelId: id, action: "D", syncGroups: g },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export async function addInitiativeParent(
  ctx: CommandContext,
  workspaceId: string,
  input: InitiativeParentInput,
) {
  const data = parse(initiativeParentSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      authorize(actor, "initiative.write");
      await lockInitiativeGraph(tx, workspaceId);
      // Id order, so two links between the same pair can't deadlock.
      for (const i of [data.initiativeId, data.parentId].sort())
        await lockInitiative(tx, workspaceId, i, "share");
      const graph = await loadGraph(tx, workspaceId);
      const row = await insertParent(tx, workspaceId, graph, data, "parentId");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiativeParent,
            modelId: row.id,
            action: "I",
            syncGroups: membersOf(workspaceId),
            data: toSyncedInitiativeParent(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedInitiativeParent(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "It's already nested there");
    throw e;
  }
}

async function removeLink(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  table: typeof schema.initiativeParent | typeof schema.initiativeProject,
  model: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
    authorize(actor, "initiative.write");
    await lockInitiativeGraph(tx, workspaceId);
    const [row] = await tx
      .delete(table)
      .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
      .returning({ id: table.id });
    if (!row) throw new CommandError("not_found", "Link not found");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [{ model, modelId: id, action: "D", syncGroups: membersOf(workspaceId) }],
      ctx.clientTxId ?? null,
    );
  });
}

export const removeInitiativeParent = (ctx: CommandContext, workspaceId: string, id: string) =>
  removeLink(ctx, workspaceId, id, schema.initiativeParent, MODELS.initiativeParent);

export async function addInitiativeProject(
  ctx: CommandContext,
  workspaceId: string,
  input: InitiativeProjectInput,
) {
  const data = parse(initiativeProjectSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      authorize(actor, "initiative.write");
      await lockInitiativeGraph(tx, workspaceId);
      await lockInitiative(tx, workspaceId, data.initiativeId, "share");
      const row = await insertProject(tx, actor, data, "projectId");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiativeProject,
            modelId: row.id,
            action: "I",
            syncGroups: membersOf(workspaceId),
            data: toSyncedInitiativeProject(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedInitiativeProject(row);
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "That project is already part of this initiative");
    throw e;
  }
}

export const removeInitiativeProject = (ctx: CommandContext, workspaceId: string, id: string) =>
  removeLink(ctx, workspaceId, id, schema.initiativeProject, MODELS.initiativeProject);

/** The markdown copy of an initiative's rich description (derived data, like issues'). */
export async function applyInitiativeDescriptionSnapshot(
  ctx: CommandContext,
  workspaceId: string,
  initiativeId: string,
  markdown: string,
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ description: schema.initiative.description })
      .from(schema.initiative)
      .where(
        and(
          eq(schema.initiative.id, initiativeId),
          eq(schema.initiative.workspaceId, workspaceId),
          isNull(schema.initiative.deletedAt),
        ),
      )
      .for("update");
    const next = markdown === "" ? null : markdown;
    if (!row || (row.description ?? null) === next) return false;
    const now = new Date();
    await tx
      .update(schema.initiative)
      .set({ description: next, updatedAt: now })
      .where(eq(schema.initiative.id, initiativeId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.initiative,
          modelId: initiativeId,
          action: "U",
          syncGroups: membersOf(workspaceId),
          data: { description: next, updatedAt: now.toISOString() },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return true;
  });
}
