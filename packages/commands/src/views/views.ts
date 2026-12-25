/**
 * Saved views (Batch 6, V3). The scope decides who sees a view and where it syncs (D32):
 * personal → its owner (`user:`), team → that team's members (`team:`), workspace → members but
 * not guests (`wsm:`). Its owner edits it; so do team owners for a team view and workspace admins
 * for any shared one. Someone who can't see a view gets `not_found`, never `forbidden`.
 */
import { schema } from "@clyra/db";
import {
  type CreateViewInput,
  createViewSchema,
  type DuplicateViewInput,
  duplicateViewSchema,
  type MoveViewInput,
  moveViewSchema,
  setViewOwnerSchema,
  type UpdateViewInput,
  updateViewSchema,
  type ViewKind,
  type ViewScope,
  type ViewSubscriptionInput,
  viewFilterSchema,
  viewSubscriptionSchema,
} from "@clyra/domain";
import { and, eq, isNotNull, isNull, max, type SQL } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedView, toSyncedViewSubscription } from "../shared/models.ts";
import { type Actor, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

type ViewRow = typeof schema.view.$inferSelect;

/** The one sync group a view lives in. */
function viewGroup(row: Pick<ViewRow, "workspaceId" | "scope" | "teamId" | "ownerId">) {
  if (row.scope === "personal") return groups.user(row.ownerId as string);
  if (row.scope === "team") return groups.team(row.teamId as string);
  return groups.members(row.workspaceId);
}

/** Can the actor see this view? Exported for favorites (visibility). */
export function canSeeView(actor: Actor, row: Pick<ViewRow, "scope" | "ownerId" | "teamId">) {
  if (row.scope === "personal") return row.ownerId === actor.principalId;
  if (row.scope === "team") return !!row.teamId && actor.teamIds.has(row.teamId);
  return actor.role !== "guest";
}

function canEdit(actor: Actor, row: ViewRow) {
  if (!canSeeView(actor, row)) return false;
  if (row.ownerId === actor.principalId) return true;
  if (row.scope === "personal") return false;
  if (actor.role === "owner" || actor.role === "admin") return true;
  return row.scope === "team" && !!row.teamId && actor.ownerOfTeamIds.has(row.teamId);
}

/** Where a view may be put: guests keep personal views only, and a team must be open to you. */
function assertPlacement(actor: Actor, scope: ViewScope, teamId: string | null) {
  if (scope === "personal") return;
  if (actor.role === "guest")
    throw new CommandError("forbidden", "Guests can only save personal views", "scope");
  if (scope === "team") {
    if (!teamId || !actor.teamIds.has(teamId))
      throw new CommandError("not_found", "Team not found", "teamId");
    if (actor.retiredTeamIds?.has(teamId)) throw new CommandError("conflict", "Team is retired");
  }
}

function checkFilter(kind: ViewKind, filter: unknown) {
  return parse(viewFilterSchema(kind), filter);
}

async function loadView(
  tx: Tx,
  actor: Actor,
  id: string,
  opts: { deleted?: boolean; edit?: boolean } = {},
) {
  const [row] = await tx
    .select()
    .from(schema.view)
    .where(
      and(
        eq(schema.view.id, id),
        eq(schema.view.workspaceId, actor.workspaceId),
        opts.deleted ? isNotNull(schema.view.deletedAt) : isNull(schema.view.deletedAt),
      ),
    )
    .for("update");
  if (!row || !canSeeView(actor, row)) throw new CommandError("not_found", "View not found");
  if (opts.edit && !canEdit(actor, row))
    throw new CommandError("forbidden", "Only the view's owner or an admin can change it");
  return row;
}

/** Last in its list: the same scope, and the same team or owner. */
async function nextSortOrder(
  tx: Tx,
  workspaceId: string,
  scope: ViewScope,
  teamId: string | null,
  ownerId: string,
) {
  const where: SQL[] = [eq(schema.view.workspaceId, workspaceId), eq(schema.view.scope, scope)];
  if (scope === "team" && teamId) where.push(eq(schema.view.teamId, teamId));
  if (scope === "personal") where.push(eq(schema.view.ownerId, ownerId));
  const [r] = await tx
    .select({ top: max(schema.view.sortOrder) })
    .from(schema.view)
    .where(and(...where));
  return (r?.top ?? 0) + 1;
}

const viewAction = (row: ViewRow, action: "I" | "U"): PendingAction => ({
  model: MODELS.view,
  modelId: row.id,
  action,
  syncGroups: [viewGroup(row)],
  data: toSyncedView(row) as unknown as Record<string, unknown>,
});

const removeAction = (row: ViewRow): PendingAction => ({
  model: MODELS.view,
  modelId: row.id,
  action: "D",
  syncGroups: [viewGroup(row)],
  data: null,
});

function sync(tx: Tx, ctx: CommandContext, workspaceId: string, actions: PendingAction[]) {
  return appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
}

/** Shared views leave a trail in the audit log; personal ones are nobody else's business. */
async function auditShared(
  tx: Tx,
  ctx: CommandContext,
  row: ViewRow,
  type: "view.deleted" | "view.restored" | "view.moved" | "view.owner_changed",
  extra: Record<string, unknown> = {},
) {
  if (row.scope === "personal" && type !== "view.moved") return;
  await audit(tx, ctx, row.workspaceId, type, { viewId: row.id, name: row.name, ...extra });
}

export async function createView(ctx: CommandContext, workspaceId: string, input: CreateViewInput) {
  const data = parse(createViewSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const teamId = data.scope === "team" ? (data.teamId ?? null) : null;
    assertPlacement(actor, data.scope, teamId);
    const [row] = await tx
      .insert(schema.view)
      .values({
        id: data.id,
        workspaceId,
        kind: data.kind,
        scope: data.scope,
        teamId,
        ownerId: ctx.principalId,
        creatorId: ctx.principalId,
        name: data.name,
        description: data.description ?? null,
        icon: data.icon ?? null,
        color: data.color ?? null,
        filter: checkFilter(data.kind, data.filter),
        display: data.display ?? {},
        contextual: data.contextual ?? false,
        sortOrder: await nextSortOrder(tx, workspaceId, data.scope, teamId, ctx.principalId),
      })
      .returning();
    if (!row) throw new Error("insert failed");
    await sync(tx, ctx, workspaceId, [viewAction(row, "I")]);
    return toSyncedView(row);
  });
}

export async function updateView(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateViewInput,
) {
  const data = parse(updateViewSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await loadView(tx, actor, id, { edit: true });
    const [row] = await tx
      .update(schema.view)
      .set({
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.icon !== undefined && { icon: data.icon }),
        ...(data.color !== undefined && { color: data.color }),
        ...(data.filter !== undefined && { filter: checkFilter(prev.kind, data.filter) }),
        ...(data.display !== undefined && { display: data.display }),
        ...(data.sortOrder !== undefined && { sortOrder: data.sortOrder }),
        updatedAt: new Date(),
      })
      .where(eq(schema.view.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await sync(tx, ctx, workspaceId, [viewAction(row, "U")]);
    return toSyncedView(row);
  });
}

/**
 * Change who a view is for. Its rows leave the old group and arrive in the new one; making a
 * view personal makes it yours, since a personal view is only ever its owner's.
 */
export async function moveView(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: MoveViewInput,
) {
  const data = parse(moveViewSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await loadView(tx, actor, id, { edit: true });
    const teamId = data.scope === "team" ? (data.teamId ?? null) : null;
    assertPlacement(actor, data.scope, teamId);
    const ownerId = data.scope === "personal" ? ctx.principalId : prev.ownerId;
    if (prev.scope === data.scope && prev.teamId === teamId && prev.ownerId === ownerId)
      return toSyncedView(prev);
    const [row] = await tx
      .update(schema.view)
      .set({
        scope: data.scope,
        teamId,
        ownerId,
        // A team tab stays one only within its team's scope.
        contextual: data.scope === "team" && prev.contextual,
        sortOrder: await nextSortOrder(tx, workspaceId, data.scope, teamId, ctx.principalId),
        updatedAt: new Date(),
      })
      .where(eq(schema.view.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    const actions =
      viewGroup(prev) === viewGroup(row)
        ? [viewAction(row, "U")]
        : [removeAction(prev), viewAction(row, "I")];
    await sync(tx, ctx, workspaceId, actions);
    await auditShared(tx, ctx, prev.scope === "personal" ? row : prev, "view.moved", {
      from: prev.scope,
      to: row.scope,
    });
    return toSyncedView(row);
  });
}

/** Hand a shared view to another member who can see it. Personal views stay with their owner. */
export async function setViewOwner(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: { ownerId: string },
) {
  const data = parse(setViewOwnerSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await loadView(tx, actor, id, { edit: true });
    if (prev.scope === "personal")
      throw new CommandError("validation", "Share the view before handing it over", "ownerId");
    const next = await loadActor(tx, workspaceId, data.ownerId).catch(() => {
      throw new CommandError("not_found", "Member not found", "ownerId");
    });
    if (!canSeeView(next, prev))
      throw new CommandError("validation", "They can't see this view", "ownerId");
    const [row] = await tx
      .update(schema.view)
      .set({ ownerId: data.ownerId, updatedAt: new Date() })
      .where(eq(schema.view.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await sync(tx, ctx, workspaceId, [viewAction(row, "U")]);
    await auditShared(tx, ctx, row, "view.owner_changed", { ownerId: data.ownerId });
    return toSyncedView(row);
  });
}

/** Copy a view you can see; the copy is yours and personal unless you say otherwise. */
export async function duplicateView(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: DuplicateViewInput,
) {
  const data = parse(duplicateViewSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const source = await loadView(tx, actor, id);
    const teamId = data.scope === "team" ? (data.teamId ?? null) : null;
    assertPlacement(actor, data.scope, teamId);
    const [row] = await tx
      .insert(schema.view)
      .values({
        id: data.id,
        workspaceId,
        kind: source.kind,
        scope: data.scope,
        teamId,
        ownerId: ctx.principalId,
        creatorId: ctx.principalId,
        name: data.name ?? `${source.name} (copy)`.slice(0, 80),
        description: source.description,
        icon: source.icon,
        color: source.color,
        filter: source.filter,
        display: source.display,
        sortOrder: await nextSortOrder(tx, workspaceId, data.scope, teamId, ctx.principalId),
      })
      .returning();
    if (!row) throw new Error("insert failed");
    await sync(tx, ctx, workspaceId, [viewAction(row, "I")]);
    return toSyncedView(row);
  });
}

/** Soft delete: the view leaves every replica and can be restored from the API. */
export async function deleteView(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await loadView(tx, actor, id, { edit: true });
    await tx
      .update(schema.view)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.view.id, id));
    await sync(tx, ctx, workspaceId, [removeAction(prev)]);
    await auditShared(tx, ctx, prev, "view.deleted");
  });
}

export async function restoreView(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await loadView(tx, actor, id, { deleted: true, edit: true });
    const [row] = await tx
      .update(schema.view)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(schema.view.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await sync(tx, ctx, workspaceId, [viewAction(row, "I")]);
    await auditShared(tx, ctx, row, "view.restored");
    return toSyncedView(row);
  });
}

/** Follow an issue view (V8 sends the notifications). Subscribing again changes the choices. */
export async function subscribeView(
  ctx: CommandContext,
  workspaceId: string,
  viewId: string,
  input: ViewSubscriptionInput & { id: string },
) {
  const data = parse(viewSubscriptionSchema, input);
  const newId = parse(createViewSchema.shape.id, input.id);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const view = await loadView(tx, actor, viewId);
    if (view.kind !== "issue")
      throw new CommandError("validation", "Only issue views can be followed");
    const [row] = await tx
      .insert(schema.viewSubscription)
      .values({
        id: newId,
        workspaceId,
        viewId,
        userId: ctx.principalId,
        onAdded: data.onAdded,
        onDone: data.onDone,
      })
      .onConflictDoUpdate({
        target: [schema.viewSubscription.viewId, schema.viewSubscription.userId],
        set: { onAdded: data.onAdded, onDone: data.onDone },
      })
      .returning();
    if (!row) throw new Error("upsert failed");
    await sync(tx, ctx, workspaceId, [
      {
        model: MODELS.viewSubscription,
        modelId: row.id,
        action: row.id === newId ? "I" : "U",
        syncGroups: [groups.user(ctx.principalId)],
        data: toSyncedViewSubscription(row) as unknown as Record<string, unknown>,
      },
    ]);
    return toSyncedViewSubscription(row);
  });
}

/** Stop following, by the view (REST) or by the subscription row (sync). */
export async function unsubscribeView(
  ctx: CommandContext,
  workspaceId: string,
  ref: { viewId: string } | { id: string },
) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const [row] = await tx
      .delete(schema.viewSubscription)
      .where(
        and(
          eq(schema.viewSubscription.workspaceId, workspaceId),
          "id" in ref
            ? eq(schema.viewSubscription.id, ref.id)
            : eq(schema.viewSubscription.viewId, ref.viewId),
          eq(schema.viewSubscription.userId, ctx.principalId),
        ),
      )
      .returning();
    if (!row) return;
    await sync(tx, ctx, workspaceId, [
      {
        model: MODELS.viewSubscription,
        modelId: row.id,
        action: "D",
        syncGroups: [groups.user(ctx.principalId)],
        data: null,
      },
    ]);
  });
}
