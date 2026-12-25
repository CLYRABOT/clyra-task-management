/**
 * Project updates: a health (on track, at risk, off track) and a short write-up. The latest one
 * is the project's current health. They sync to the project's teams, like its milestones.
 */
import { schema } from "@clyra/db";
import {
  type ProjectUpdateCreateInput,
  type ProjectUpdateEditInput,
  type ProjectUpdateReactionInput,
  projectUpdateCreateSchema,
  projectUpdateEditSchema,
  projectUpdateReactionSchema,
} from "@clyra/domain";
import { isEmptyDoc, type JSONContent, jsonToMarkdown, parseDocJSON } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedProjectUpdate, toSyncedProjectUpdateReaction } from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { type Actor, authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { lockProject } from "./projects.ts";

const teamGroups = (teamIds: readonly string[]) => teamIds.map(groups.team);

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
 * The update and its project's teams, with the project share-locked so its teams can't change
 * before the sync actions are written. An update of a project you can't see looks missing.
 */
async function visibleUpdate(
  tx: Tx,
  actor: Actor,
  updateId: string,
  lock: "update" | "key share" = "update",
) {
  const [update] = await tx
    .select()
    .from(schema.projectUpdate)
    .where(
      and(
        eq(schema.projectUpdate.id, updateId),
        eq(schema.projectUpdate.workspaceId, actor.workspaceId),
      ),
    );
  if (!update) throw new CommandError("not_found", "Update not found");
  const { links } = await lockProject(tx, actor, update.projectId, "share").catch((e) => {
    if (e instanceof CommandError && e.code === "not_found")
      throw new CommandError("not_found", "Update not found");
    throw e;
  });
  // Locked after the project (the order every writer uses), so a concurrent delete either
  // happens first and we see it gone, or waits for us.
  const [locked] = await tx
    .select()
    .from(schema.projectUpdate)
    .where(eq(schema.projectUpdate.id, updateId))
    .for(lock);
  if (!locked) throw new CommandError("not_found", "Update not found");
  return { update: locked, teamIds: links.teamIds };
}

/** Post an update. Anyone who can edit the project may post one. */
export async function createProjectUpdate(
  ctx: CommandContext,
  workspaceId: string,
  input: ProjectUpdateCreateInput,
) {
  const data = parse(projectUpdateCreateSchema, input);
  const { body, markdown } = checkedBody(data.body);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      const { links } = await lockProject(tx, actor, data.projectId, "share");
      authorize(actor, "project.write", { teamIds: links.teamIds });
      const [existing] = await tx
        .select({ id: schema.projectUpdate.id })
        .from(schema.projectUpdate)
        .where(eq(schema.projectUpdate.id, data.id));
      if (existing) throw new CommandError("conflict", "This update already exists", "id");
      const [row] = await tx
        .insert(schema.projectUpdate)
        .values({
          id: data.id,
          workspaceId,
          projectId: data.projectId,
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
            model: MODELS.projectUpdate,
            modelId: row.id,
            action: "I",
            syncGroups: teamGroups(links.teamIds),
            data: toSyncedProjectUpdate(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      await emit(tx, workspaceId, ctx.principalId, [
        {
          topic: "project_update.created",
          payload: { updateId: row.id, projectId: row.projectId, health: row.health },
        },
      ]);
      return toSyncedProjectUpdate(row);
    })
    .catch((e: unknown) => {
      // Two posts racing with the same id: the loser hits the primary key.
      if (isUniqueViolation(e))
        throw new CommandError("conflict", "This update already exists", "id");
      throw e;
    });
}

/** Change your own update's health or text. */
export async function updateProjectUpdate(
  ctx: CommandContext,
  workspaceId: string,
  updateId: string,
  input: ProjectUpdateEditInput,
) {
  const data = parse(projectUpdateEditSchema, input);
  const checked = data.body ? checkedBody(data.body) : null;
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { update, teamIds } = await visibleUpdate(tx, actor, updateId);
    // Editing and deleting are writes to the project: a guest can't, even on their own update.
    authorize(actor, "project.write", { teamIds });
    if (update.userId !== ctx.principalId)
      throw new CommandError("forbidden", "Only the author can edit an update");
    const now = new Date();
    const [row] = await tx
      .update(schema.projectUpdate)
      .set({
        ...(data.health ? { health: data.health } : {}),
        ...(checked ? { body: checked.body, bodyMarkdown: checked.markdown } : {}),
        editedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.projectUpdate.id, updateId))
      .returning();
    if (!row) throw new Error("update failed");
    const synced = toSyncedProjectUpdate(row);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.projectUpdate,
          modelId: updateId,
          action: "U",
          syncGroups: teamGroups(teamIds),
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
export async function deleteProjectUpdate(
  ctx: CommandContext,
  workspaceId: string,
  updateId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { update, teamIds } = await visibleUpdate(tx, actor, updateId);
    // Editing and deleting are writes to the project: a guest can't, even on their own update.
    authorize(actor, "project.write", { teamIds });
    const admin = actor.role === "owner" || actor.role === "admin";
    if (update.userId !== ctx.principalId && !admin)
      throw new CommandError("forbidden", "Only the author or an admin can delete an update");
    const reactions = await tx
      .select({ id: schema.projectUpdateReaction.id })
      .from(schema.projectUpdateReaction)
      .where(eq(schema.projectUpdateReaction.updateId, updateId));
    // The foreign key cascades to the reactions.
    await tx.delete(schema.projectUpdate).where(eq(schema.projectUpdate.id, updateId));
    const g = teamGroups(teamIds);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...reactions.map((r) => ({
          model: MODELS.projectUpdateReaction,
          modelId: r.id,
          action: "D" as const,
          syncGroups: g,
        })),
        { model: MODELS.projectUpdate, modelId: updateId, action: "D", syncGroups: g },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/** React to an update. Anyone who can see the project may react (guests included). */
export async function createProjectUpdateReaction(
  ctx: CommandContext,
  workspaceId: string,
  input: ProjectUpdateReactionInput,
) {
  const data = parse(projectUpdateReactionSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      const { update, teamIds } = await visibleUpdate(tx, actor, data.updateId, "key share");
      const [row] = await tx
        .insert(schema.projectUpdateReaction)
        .values({
          id: data.id,
          workspaceId,
          projectId: update.projectId,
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
            model: MODELS.projectUpdateReaction,
            modelId: row.id,
            action: "I",
            syncGroups: teamGroups(teamIds),
            data: toSyncedProjectUpdateReaction(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedProjectUpdateReaction(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "You already reacted with this");
    throw e;
  }
}

/** Remove one of your own reactions on an update. */
export async function deleteProjectUpdateReaction(
  ctx: CommandContext,
  workspaceId: string,
  reactionId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [reaction] = await tx
      .select()
      .from(schema.projectUpdateReaction)
      .where(
        and(
          eq(schema.projectUpdateReaction.id, reactionId),
          eq(schema.projectUpdateReaction.workspaceId, workspaceId),
        ),
      );
    // Someone else's reaction looks the same as a missing one.
    if (!reaction || reaction.userId !== ctx.principalId)
      throw new CommandError("not_found", "Reaction not found");
    const { teamIds } = await visibleUpdate(tx, actor, reaction.updateId, "key share").catch(
      (e) => {
        if (e instanceof CommandError && e.code === "not_found")
          throw new CommandError("not_found", "Reaction not found");
        throw e;
      },
    );
    await tx
      .delete(schema.projectUpdateReaction)
      .where(eq(schema.projectUpdateReaction.id, reactionId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.projectUpdateReaction,
          modelId: reactionId,
          action: "D",
          syncGroups: teamGroups(teamIds),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
