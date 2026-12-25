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
  teamDocumentSharingSchema,
} from "@clyra/domain";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import {
  announceTree,
  type DocumentRow,
  documentAccessOf,
  documentGroups,
  requireDocument,
  teamLinkRules,
  withdrawTree,
} from "../document-access/index.ts";
import { activeRole } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedDocumentMember, toSyncedTeam } from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { type Actor, authorize, can, loadActor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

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
    // The team's link policy (DOC12): whether links work at all, and who may set them.
    const rules = await teamLinkRules(tx, root);
    if (rules && !rules.on && linkAccess !== "none")
      throw new CommandError("forbidden", "This team has turned off sharing documents by link");
    if (rules?.sharers === "owners" && !can(actor, "team.manage", { teamId: rules.teamId }))
      throw new CommandError("forbidden", "Only team owners can change link access here");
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

/**
 * Team settings → Access & permissions → documents (DOC12): turn link sharing of the team's
 * documents (team and issue documents) on or off, and choose who may set link access. Team owners
 * and workspace admins. Turning sharing off withdraws the documents from people who had them only
 * through a link; turning it back on returns them, since the stored link access is kept.
 */
export async function updateTeamDocumentSharing(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: unknown,
) {
  const patch = parse(teamDocumentSharingSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId });
    const [prev] = await tx
      .select()
      .from(schema.team)
      .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
      .for("update");
    if (!prev) throw new CommandError("not_found", "Team not found");
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
      (k) => patch[k] !== undefined && patch[k] !== prev[k],
    );
    if (changed.length === 0) return toSyncedTeam(prev);

    // Trees whose link viewers come or go with the switch: linked team and issue documents.
    const roots =
      patch.docLinkSharing !== undefined && patch.docLinkSharing !== prev.docLinkSharing
        ? await tx
            .select()
            .from(schema.document)
            .where(
              and(
                eq(schema.document.workspaceId, workspaceId),
                isNull(schema.document.parentId),
                isNull(schema.document.deletedAt),
                ne(schema.document.linkAccess, "none"),
                or(
                  and(eq(schema.document.container, "team"), eq(schema.document.teamId, teamId)),
                  and(
                    eq(schema.document.container, "issue"),
                    inArray(
                      schema.document.issueId,
                      tx
                        .select({ id: schema.issue.id })
                        .from(schema.issue)
                        .where(eq(schema.issue.teamId, teamId)),
                    ),
                  ),
                ),
              ),
            )
        : [];
    const before = new Map<string, string[]>();
    for (const r of roots) before.set(r.id, await documentGroups(tx, r));

    const [team] = await tx
      .update(schema.team)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new Error("update failed");
    const actions: PendingAction[] = [
      {
        model: MODELS.team,
        modelId: teamId,
        action: "U",
        syncGroups: teamRowGroups(team),
        data: Object.fromEntries(changed.map((k) => [k, team[k]])),
      },
    ];
    const userOf = (g: string) => (g.startsWith("user:") ? g.slice(5) : null);
    const present = (ids: (string | null)[]) => ids.filter((p): p is string => !!p);
    for (const r of roots) {
      const was = before.get(r.id) ?? [];
      const now = await documentGroups(tx, r);
      const gained = present(now.filter((g) => !was.includes(g)).map(userOf));
      const lost = present(was.filter((g) => !now.includes(g)).map(userOf));
      actions.push(...(await announceTree(tx, r, gained)));
      actions.push(...(await withdrawTree(tx, r, lost, reaches(tx, r))));
    }
    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId,
      from: Object.fromEntries(changed.map((k) => [k, prev[k]])),
      to: Object.fromEntries(changed.map((k) => [k, team[k]])),
    });
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedTeam(team);
  });
}
