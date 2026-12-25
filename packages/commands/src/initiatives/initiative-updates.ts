/**
 * Initiative updates: a health (on track, at risk, off track) and a short write-up. The latest
 * one is the initiative's current health. Like initiatives, they sync to the members group, so
 * guests never see them.
 */
import { schema } from "@clyra/db";
import {
  type InitiativeUpdateCreateInput,
  type InitiativeUpdateEditInput,
  type InitiativeUpdateReactionInput,
  initiativeUpdateCreateSchema,
  initiativeUpdateEditSchema,
  initiativeUpdateReactionSchema,
} from "@clyra/domain";
import { isEmptyDoc, type JSONContent, jsonToMarkdown, parseDocJSON } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedInitiativeUpdate,
  toSyncedInitiativeUpdateReaction,
} from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { lockInitiative } from "./initiatives.ts";

const membersOf = (workspaceId: string) => [groups.members(workspaceId)];

function checkedBody(raw: Record<string, unknown>): { body: JSONContent; markdown: string } {
  let body: JSONContent;
  try {
    body = parseDocJSON(raw);
  } catch {
    throw new CommandError("validation", "This update can't be saved", "body");
  }
  if (isEmptyDoc(body)) throw new CommandError("validation", "Write something first", "body");
  return { body, markdown: jsonToMarkdown(body) };
}

/**
 * The update, row-locked after its initiative (the order every writer uses), so a concurrent
 * delete of either is seen as missing. An update of a deleted initiative looks missing too.
 */
async function liveUpdate(
  tx: Tx,
  workspaceId: string,
  updateId: string,
  lock: "update" | "key share" = "update",
) {
  const [update] = await tx
    .select()
    .from(schema.initiativeUpdate)
    .where(
      and(
        eq(schema.initiativeUpdate.id, updateId),
        eq(schema.initiativeUpdate.workspaceId, workspaceId),
      ),
    );
  if (!update) throw new CommandError("not_found", "Update not found");
  await lockInitiative(tx, workspaceId, update.initiativeId, "share").catch((e) => {
    if (e instanceof CommandError && e.code === "not_found")
      throw new CommandError("not_found", "Update not found");
    throw e;
  });
  const [locked] = await tx
    .select()
    .from(schema.initiativeUpdate)
    .where(eq(schema.initiativeUpdate.id, updateId))
    .for(lock);
  if (!locked) throw new CommandError("not_found", "Update not found");
  return locked;
}

/** Post an update. Any member who can edit initiatives may post one. */
export async function createInitiativeUpdate(
  ctx: CommandContext,
  workspaceId: string,
  input: InitiativeUpdateCreateInput,
) {
  const data = parse(initiativeUpdateCreateSchema, input);
  const { body, markdown } = checkedBody(data.body);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      authorize(actor, "initiative.write");
      await lockInitiative(tx, workspaceId, data.initiativeId, "share");
      const [existing] = await tx
        .select({ id: schema.initiativeUpdate.id })
        .from(schema.initiativeUpdate)
        .where(eq(schema.initiativeUpdate.id, data.id));
      if (existing) throw new CommandError("conflict", "This update already exists", "id");
      const [row] = await tx
        .insert(schema.initiativeUpdate)
        .values({
          id: data.id,
          workspaceId,
          initiativeId: data.initiativeId,
          userId: ctx.principalId,
          health: data.health,
          body,
          bodyMarkdown: markdown,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiativeUpdate,
            modelId: row.id,
            action: "I",
            syncGroups: membersOf(workspaceId),
            data: toSyncedInitiativeUpdate(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      await emit(tx, workspaceId, ctx.principalId, [
        {
          topic: "initiative_update.created",
          payload: { updateId: row.id, initiativeId: row.initiativeId, health: row.health },
        },
      ]);
      return toSyncedInitiativeUpdate(row);
    })
    .catch((e: unknown) => {
      // Two posts racing with the same id: the loser hits the primary key.
      if (isUniqueViolation(e))
        throw new CommandError("conflict", "This update already exists", "id");
      throw e;
    });
}

/** Change your own update's health or text. */
export async function updateInitiativeUpdate(
  ctx: CommandContext,
  workspaceId: string,
  updateId: string,
  input: InitiativeUpdateEditInput,
) {
  const data = parse(initiativeUpdateEditSchema, input);
  const checked = data.body ? checkedBody(data.body) : null;
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "initiative.write");
    const update = await liveUpdate(tx, workspaceId, updateId);
    if (update.userId !== ctx.principalId)
      throw new CommandError("forbidden", "Only the author can edit an update");
    const now = new Date();
    const [row] = await tx
      .update(schema.initiativeUpdate)
      .set({
        ...(data.health ? { health: data.health } : {}),
        ...(checked ? { body: checked.body, bodyMarkdown: checked.markdown } : {}),
        editedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.initiativeUpdate.id, updateId))
      .returning();
    if (!row) throw new Error("update failed");
    const synced = toSyncedInitiativeUpdate(row);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.initiativeUpdate,
          modelId: updateId,
          action: "U",
          syncGroups: membersOf(workspaceId),
          data: {
            ...(data.health ? { health: synced.health } : {}),
            ...(checked ? { body: synced.body } : {}),
            editedAt: synced.editedAt,
            updatedAt: synced.updatedAt,
          },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return synced;
  });
}

/** Delete an update: its author or a workspace admin. Its reactions go with it. */
export async function deleteInitiativeUpdate(
  ctx: CommandContext,
  workspaceId: string,
  updateId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "initiative.write");
    const update = await liveUpdate(tx, workspaceId, updateId);
    const admin = actor.role === "owner" || actor.role === "admin";
    if (update.userId !== ctx.principalId && !admin)
      throw new CommandError("forbidden", "Only the author or an admin can delete an update");
    const reactions = await tx
      .select({ id: schema.initiativeUpdateReaction.id })
      .from(schema.initiativeUpdateReaction)
      .where(eq(schema.initiativeUpdateReaction.updateId, updateId));
    // The foreign key cascades to the reactions.
    await tx.delete(schema.initiativeUpdate).where(eq(schema.initiativeUpdate.id, updateId));
    const g = membersOf(workspaceId);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...reactions.map((r) => ({
          model: MODELS.initiativeUpdateReaction,
          modelId: r.id,
          action: "D" as const,
          syncGroups: g,
        })),
        { model: MODELS.initiativeUpdate, modelId: updateId, action: "D", syncGroups: g },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/** React to an update. Anyone who can see initiatives may react. */
export async function createInitiativeUpdateReaction(
  ctx: CommandContext,
  workspaceId: string,
  input: InitiativeUpdateReactionInput,
) {
  const data = parse(initiativeUpdateReactionSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      authorize(actor, "initiative.read");
      const update = await liveUpdate(tx, workspaceId, data.updateId, "key share");
      const [row] = await tx
        .insert(schema.initiativeUpdateReaction)
        .values({
          id: data.id,
          workspaceId,
          initiativeId: update.initiativeId,
          updateId: update.id,
          userId: ctx.principalId,
          emoji: data.emoji,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.initiativeUpdateReaction,
            modelId: row.id,
            action: "I",
            syncGroups: membersOf(workspaceId),
            data: toSyncedInitiativeUpdateReaction(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedInitiativeUpdateReaction(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "You already reacted with this");
    throw e;
  }
}

/** Remove one of your own reactions on an update. */
export async function deleteInitiativeUpdateReaction(
  ctx: CommandContext,
  workspaceId: string,
  reactionId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "initiative.read");
    const [reaction] = await tx
      .select()
      .from(schema.initiativeUpdateReaction)
      .where(
        and(
          eq(schema.initiativeUpdateReaction.id, reactionId),
          eq(schema.initiativeUpdateReaction.workspaceId, workspaceId),
        ),
      );
    // Someone else's reaction looks the same as a missing one.
    if (!reaction || reaction.userId !== ctx.principalId)
      throw new CommandError("not_found", "Reaction not found");
    await liveUpdate(tx, workspaceId, reaction.updateId, "key share").catch((e) => {
      if (e instanceof CommandError && e.code === "not_found")
        throw new CommandError("not_found", "Reaction not found");
      throw e;
    });
    await tx
      .delete(schema.initiativeUpdateReaction)
      .where(eq(schema.initiativeUpdateReaction.id, reactionId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.initiativeUpdateReaction,
          modelId: reactionId,
          action: "D",
          syncGroups: membersOf(workspaceId),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
