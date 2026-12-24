/**
 * Favorites and favorite folders: personal sidebar shortcuts. Only the owner reads or writes
 * them, and they sync to the owner's `user:` group alone. A favorite may only point at something
 * its owner can see; losing access later just hides it (the client skips missing targets).
 */
import { schema } from "@clyra/db";
import {
  type CreateFavoriteFolderInput,
  type CreateFavoriteInput,
  createFavoriteFolderSchema,
  createFavoriteSchema,
  type FavoriteTarget,
  type MoveFavoriteInput,
  moveFavoriteSchema,
  type UpdateFavoriteFolderInput,
  updateFavoriteFolderSchema,
} from "@clyra/domain";
import { and, eq, isNull, max } from "drizzle-orm";
import { isUniqueViolation } from "./access.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { lockInitiative } from "./initiatives.ts";
import { MODELS, toSyncedFavorite, toSyncedFavoriteFolder } from "./models.ts";
import { type Actor, authorize, can, loadActor } from "./policy.ts";
import { lockProject } from "./projects.ts";
import { appendSyncActions, groups } from "./sync.ts";
import { parse } from "./validate.ts";

type FavoriteRow = typeof schema.favorite.$inferSelect;
type FolderRow = typeof schema.favoriteFolder.$inferSelect;

const notFound = () => new CommandError("not_found", "Not found");

/** Throws not_found unless the actor can see what the favorite would point at. */
async function assertVisible(tx: Tx, actor: Actor, target: FavoriteTarget) {
  const ws = actor.workspaceId;
  switch (target.kind) {
    case "issue": {
      const [row] = await tx
        .select({ teamId: schema.issue.teamId })
        .from(schema.issue)
        .where(
          and(
            eq(schema.issue.id, target.issueId),
            eq(schema.issue.workspaceId, ws),
            isNull(schema.issue.deletedAt),
          ),
        );
      if (!row || !can(actor, "issue.read", { teamId: row.teamId })) throw notFound();
      return;
    }
    case "project":
      await lockProject(tx, actor, target.projectId, "share");
      return;
    case "initiative":
      if (!can(actor, "initiative.read")) throw notFound();
      await lockInitiative(tx, ws, target.initiativeId, "share");
      return;
    case "cycle": {
      const [row] = await tx
        .select({ teamId: schema.cycle.teamId })
        .from(schema.cycle)
        .where(and(eq(schema.cycle.id, target.cycleId), eq(schema.cycle.workspaceId, ws)));
      if (!row || !can(actor, "issue.read", { teamId: row.teamId })) throw notFound();
      return;
    }
    case "team_issues":
      if (!actor.teamIds.has(target.teamId)) throw notFound();
      return;
    case "page":
      if (target.view === "initiatives") authorize(actor, "initiative.read");
      return;
  }
}

function targetColumns(target: FavoriteTarget) {
  return {
    issueId: target.kind === "issue" ? target.issueId : null,
    projectId: target.kind === "project" ? target.projectId : null,
    initiativeId: target.kind === "initiative" ? target.initiativeId : null,
    cycleId: target.kind === "cycle" ? target.cycleId : null,
    teamId: target.kind === "team_issues" ? target.teamId : null,
    view: target.kind === "team_issues" || target.kind === "page" ? target.view : null,
  };
}

async function ownFolder(tx: Tx, ctx: CommandContext, workspaceId: string, folderId: string) {
  const [row] = await tx
    .select()
    .from(schema.favoriteFolder)
    .where(
      and(
        eq(schema.favoriteFolder.id, folderId),
        eq(schema.favoriteFolder.workspaceId, workspaceId),
        eq(schema.favoriteFolder.userId, ctx.principalId),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Folder not found", "folderId");
  return row;
}

async function ownFavorite(tx: Tx, ctx: CommandContext, workspaceId: string, id: string) {
  const [row] = await tx
    .select()
    .from(schema.favorite)
    .where(
      and(
        eq(schema.favorite.id, id),
        eq(schema.favorite.workspaceId, workspaceId),
        eq(schema.favorite.userId, ctx.principalId),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Favorite not found");
  return row;
}

/**
 * One past the last item where a new one lands: inside a folder, after its favorites; at the
 * top level, after both folders and loose favorites (they share one order).
 */
async function nextSortOrder(
  tx: Tx,
  ctx: CommandContext,
  workspaceId: string,
  folderId: string | null,
) {
  const mine = and(
    eq(schema.favorite.workspaceId, workspaceId),
    eq(schema.favorite.userId, ctx.principalId),
  );
  const [fav] = await tx
    .select({ top: max(schema.favorite.sortOrder) })
    .from(schema.favorite)
    .where(
      and(
        mine,
        folderId ? eq(schema.favorite.folderId, folderId) : isNull(schema.favorite.folderId),
      ),
    );
  let top = fav?.top ?? 0;
  if (!folderId) {
    const [folder] = await tx
      .select({ top: max(schema.favoriteFolder.sortOrder) })
      .from(schema.favoriteFolder)
      .where(
        and(
          eq(schema.favoriteFolder.workspaceId, workspaceId),
          eq(schema.favoriteFolder.userId, ctx.principalId),
        ),
      );
    top = Math.max(top, folder?.top ?? 0);
  }
  return top + 1;
}

async function sync(
  tx: Tx,
  ctx: CommandContext,
  workspaceId: string,
  actions: {
    model: string;
    modelId: string;
    action: "I" | "U" | "D";
    data: Record<string, unknown> | null;
  }[],
) {
  if (actions.length === 0) return;
  const group = [groups.user(ctx.principalId)];
  await appendSyncActions(
    tx,
    workspaceId,
    ctx.principalId,
    actions.map((a) => ({ ...a, syncGroups: group })),
    ctx.clientTxId ?? null,
  );
}

const favoriteAction = (row: FavoriteRow, action: "I" | "U") => ({
  model: MODELS.favorite,
  modelId: row.id,
  action,
  data: toSyncedFavorite(row) as unknown as Record<string, unknown>,
});

const folderAction = (row: FolderRow, action: "I" | "U") => ({
  model: MODELS.favoriteFolder,
  modelId: row.id,
  action,
  data: toSyncedFavoriteFolder(row) as unknown as Record<string, unknown>,
});

/** Star something. Starring it twice is a conflict, not a second favorite. */
export async function createFavorite(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateFavoriteInput,
) {
  const data = parse(createFavoriteSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      await assertVisible(tx, actor, data.target);
      const folderId = data.folderId ?? null;
      if (folderId) await ownFolder(tx, ctx, workspaceId, folderId);
      const [row] = await tx
        .insert(schema.favorite)
        .values({
          id: data.id,
          workspaceId,
          userId: ctx.principalId,
          folderId,
          sortOrder: data.sortOrder ?? (await nextSortOrder(tx, ctx, workspaceId, folderId)),
          kind: data.target.kind,
          ...targetColumns(data.target),
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await sync(tx, ctx, workspaceId, [favoriteAction(row, "I")]);
      return toSyncedFavorite(row);
    })
    .catch((e: unknown) => {
      if (isUniqueViolation(e)) throw new CommandError("conflict", "Already in your favorites");
      throw e;
    });
}

/** Move a favorite into or out of a folder, or to a new place in the list. */
export async function moveFavorite(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: MoveFavoriteInput,
) {
  const data = parse(moveFavoriteSchema, input);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx.principalId);
    const prev = await ownFavorite(tx, ctx, workspaceId, id);
    const folderId = data.folderId === undefined ? prev.folderId : data.folderId;
    if (folderId && folderId !== prev.folderId) await ownFolder(tx, ctx, workspaceId, folderId);
    const sortOrder =
      data.sortOrder ??
      (folderId === prev.folderId
        ? prev.sortOrder
        : await nextSortOrder(tx, ctx, workspaceId, folderId));
    const [row] = await tx
      .update(schema.favorite)
      .set({ folderId, sortOrder })
      .where(eq(schema.favorite.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await sync(tx, ctx, workspaceId, [favoriteAction(row, "U")]);
    return toSyncedFavorite(row);
  });
}

export async function deleteFavorite(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx.principalId);
    await ownFavorite(tx, ctx, workspaceId, id);
    await tx.delete(schema.favorite).where(eq(schema.favorite.id, id));
    await sync(tx, ctx, workspaceId, [
      { model: MODELS.favorite, modelId: id, action: "D", data: null },
    ]);
  });
}

export async function createFavoriteFolder(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateFavoriteFolderInput,
) {
  const data = parse(createFavoriteFolderSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      await loadActor(tx, workspaceId, ctx.principalId);
      const [row] = await tx
        .insert(schema.favoriteFolder)
        .values({
          id: data.id,
          workspaceId,
          userId: ctx.principalId,
          name: data.name,
          sortOrder: data.sortOrder ?? (await nextSortOrder(tx, ctx, workspaceId, null)),
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await sync(tx, ctx, workspaceId, [folderAction(row, "I")]);
      return toSyncedFavoriteFolder(row);
    })
    .catch((e: unknown) => {
      if (isUniqueViolation(e))
        throw new CommandError("conflict", "This folder already exists", "id");
      throw e;
    });
}

export async function updateFavoriteFolder(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateFavoriteFolderInput,
) {
  const data = parse(updateFavoriteFolderSchema, input);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx.principalId);
    const prev = await ownFolder(tx, ctx, workspaceId, id);
    const [row] = await tx
      .update(schema.favoriteFolder)
      .set({ name: data.name ?? prev.name, sortOrder: data.sortOrder ?? prev.sortOrder })
      .where(eq(schema.favoriteFolder.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await sync(tx, ctx, workspaceId, [folderAction(row, "U")]);
    return toSyncedFavoriteFolder(row);
  });
}

/** Remove a folder. Its favorites stay, moved to the top level where the folder was. */
export async function deleteFavoriteFolder(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx.principalId);
    const folder = await ownFolder(tx, ctx, workspaceId, id);
    const inside = await tx
      .select()
      .from(schema.favorite)
      .where(eq(schema.favorite.folderId, id))
      .orderBy(schema.favorite.sortOrder);
    // Spread them over the folder's slot, keeping their order: (slot, slot + 1).
    const moved: FavoriteRow[] = [];
    for (const [i, f] of inside.entries()) {
      const [row] = await tx
        .update(schema.favorite)
        .set({ folderId: null, sortOrder: folder.sortOrder + i / (inside.length + 1) })
        .where(eq(schema.favorite.id, f.id))
        .returning();
      if (row) moved.push(row);
    }
    await tx.delete(schema.favoriteFolder).where(eq(schema.favoriteFolder.id, id));
    await sync(tx, ctx, workspaceId, [
      ...moved.map((row) => favoriteAction(row, "U")),
      { model: MODELS.favoriteFolder, modelId: id, action: "D", data: null },
    ]);
  });
}
