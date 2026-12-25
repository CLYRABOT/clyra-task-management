/**
 * Sharing a document tree (DOC11): direct members and link access, both stored on the root
 * (D24). Anyone who can edit the tree may share it, except guests, who may only share what they
 * own. People who gain the tree through their own `user:` group get it sent; people who lose
 * every way to it get deletes (see `announceTree` / `withdrawTree`).
 */
import { schema } from "@clyra/db";
import {
  type DocumentLinkAccess,
  documentLinkAccessSchema,
  newId,
  type ShareDocumentInput,
  shareDocumentSchema,
} from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { activeRole } from "./access.ts";
import { audit } from "./audit.ts";
import type { CommandContext, Tx } from "./context.ts";
import {
  announceTree,
  type DocumentRow,
  documentAccessOf,
  documentGroups,
  requireDocument,
  withdrawTree,
} from "./documents-access.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedDocumentMember } from "./models.ts";
import { emit } from "./outbox.ts";
import { type Actor, loadActor } from "./policy.ts";
import { appendSyncActions, type PendingAction } from "./sync.ts";
import { parse } from "./validate.ts";

/** Load a tree the actor may share, locked so concurrent sharing changes serialize. */
async function requireSharable(tx: Tx, actor: Actor, id: string) {
  const found = await requireDocument(tx, actor, id, "edit");
  if (actor.role === "guest" && found.access !== "owner")
    throw new CommandError("forbidden", "Guests can only share documents they own");
  const [root] = await tx
    .select()
    .from(schema.document)
    .where(eq(schema.document.id, found.root.id))
    .for("update");
  if (!root) throw new CommandError("not_found", "Document not found");
  return root;
}

/** Whether `principalId` can still open the tree some way (container, membership, link). */
function reaches(tx: Tx, root: DocumentRow) {
  return async (principalId: string) => {
    try {
      const actor = await loadActor(tx, root.workspaceId, principalId);
      return (await documentAccessOf(tx, actor, root)) !== "none";
    } catch {
      return false; // no longer a member of the workspace
    }
  };
}

/** Add someone to a tree, change their role, or (role null) remove them. */
export async function shareDocument(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: ShareDocumentInput,
) {
  const data = parse(shareDocumentSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const root = await requireSharable(tx, actor, id);
    if (data.principalId === root.ownerId)
      throw new CommandError("validation", "The owner always has full access", "principalId");
    const [prev] = await tx
      .select()
      .from(schema.documentMember)
      .where(
        and(
          eq(schema.documentMember.documentId, root.id),
          eq(schema.documentMember.principalId, data.principalId),
        ),
      );
    const actions: PendingAction[] = [];
    const before = await documentGroups(tx, root);

    if (data.role === null) {
      if (!prev) return null;
      await tx.delete(schema.documentMember).where(eq(schema.documentMember.id, prev.id));
      actions.push({
        model: MODELS.documentMember,
        modelId: prev.id,
        action: "D",
        syncGroups: before,
      });
      actions.push(...(await withdrawTree(tx, root, [data.principalId], reaches(tx, root))));
      await audit(tx, ctx, workspaceId, "document.unshared", {
        documentId: root.id,
        principalId: data.principalId,
      });
      await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
      return null;
    }

    if (prev) {
      if (prev.role === data.role) return toSyncedDocumentMember(prev);
      const [row] = await tx
        .update(schema.documentMember)
        .set({ role: data.role })
        .where(eq(schema.documentMember.id, prev.id))
        .returning();
      if (!row) throw new Error("update failed");
      actions.push({
        model: MODELS.documentMember,
        modelId: row.id,
        action: "U",
        syncGroups: before,
        data: { role: data.role },
      });
      await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
      return toSyncedDocumentMember(row);
    }

    // Only active members of the workspace (guests included) can be added.
    try {
      await activeRole(tx, workspaceId, data.principalId);
    } catch {
      throw new CommandError("not_found", "Person not found", "principalId");
    }
    const hadAccess = await reaches(tx, root)(data.principalId);
    const [row] = await tx
      .insert(schema.documentMember)
      .values({
        id: newId(),
        workspaceId,
        documentId: root.id,
        principalId: data.principalId,
        role: data.role,
        addedBy: ctx.principalId,
      })
      .returning();
    if (!row) throw new Error("insert failed");
    const after = await documentGroups(tx, root);
    actions.push({
      model: MODELS.documentMember,
      modelId: row.id,
      action: "I",
      syncGroups: after,
      data: toSyncedDocumentMember(row) as unknown as Record<string, unknown>,
    });
    // Someone who couldn't see the tree before gets all of it through their own group.
    if (!hadAccess) actions.push(...(await announceTree(tx, root, [data.principalId])));
    await emit(tx, workspaceId, ctx.principalId, [
      { topic: "document.shared", payload: { documentId: root.id, principalId: data.principalId } },
    ]);
    await audit(tx, ctx, workspaceId, "document.shared", {
      documentId: root.id,
      principalId: data.principalId,
      role: data.role,
    });
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedDocumentMember(row);
  });
}

/** "Anyone in the workspace with the link": No access, Can view or Can edit. */
export async function setDocumentLinkAccess(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: { linkAccess: DocumentLinkAccess },
) {
  const { linkAccess } = parse(documentLinkAccessSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const root = await requireSharable(tx, actor, id);
    if (root.linkAccess === linkAccess) return { linkAccess };
    const before = await documentGroups(tx, root);
    const now = new Date();
    const [next] = await tx
      .update(schema.document)
      .set({ linkAccess, updatedAt: now })
      .where(eq(schema.document.id, root.id))
      .returning();
    if (!next) throw new Error("update failed");
    const after = await documentGroups(tx, next);
    const actions: PendingAction[] = [
      {
        model: MODELS.document,
        modelId: root.id,
        action: "U",
        syncGroups: [...new Set([...before, ...after])],
        data: { linkAccess, updatedAt: now.toISOString() },
      },
    ];
    // Link viewers come and go with the link: earlier openers regain it, or lose it.
    const userOf = (g: string) => (g.startsWith("user:") ? g.slice(5) : null);
    const gained = after.filter((g) => !before.includes(g)).map(userOf);
    const lost = before.filter((g) => !after.includes(g)).map(userOf);
    const present = (ids: (string | null)[]) => ids.filter((p): p is string => !!p);
    actions.push(...(await announceTree(tx, next, present(gained))));
    actions.push(...(await withdrawTree(tx, next, present(lost), reaches(tx, next))));
    await audit(tx, ctx, workspaceId, "document.link_access_changed", {
      documentId: root.id,
      linkAccess,
    });
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return { linkAccess };
  });
}
