/**
 * Document writes (Batch 4 DOC5, ADR-0013). Every page resolves access through its root (D24);
 * moving a subtree rewrites `root_id`, `depth` and the copied container columns in one
 * transaction. Bodies live in `rich_doc` as `document:<id>:body` and are saved by the collab
 * service through `saveRichDoc`.
 */
import { type Database, schema } from "@clyra/db";
import {
  type CreateDocumentInput,
  createDocumentSchema,
  type DocumentPlace,
  documentDepthProblem,
  type ImportDocumentsInput,
  importDocumentsSchema,
  type MoveDocumentInput,
  moveDocumentSchema,
  newId,
  type UpdateDocumentInput,
  updateDocumentSchema,
} from "@clyra/domain";
import {
  type JSONContent,
  jsonToMarkdown,
  jsonToYUpdate,
  markdownToJSON,
  stripCommentThreads,
  yStateToJSON,
} from "@clyra/richtext";
import { and, eq, inArray, isNull, lt, max, sql } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import {
  announceTree,
  containerAccess,
  type DocumentRow,
  documentAccessOf,
  documentGroups,
  effectiveLinkAccess,
  loadDocument,
  requireDocument,
  treeComments,
  treeRows,
  visibleDocumentRootIds,
} from "../document-access/index.ts";
import { autoSubscribe } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedDocument,
  toSyncedDocumentPin,
  toSyncedDocumentView,
} from "../shared/models.ts";
import { type Actor, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { readableTemplate } from "./document-templates.ts";

type PlaceColumns = Pick<
  DocumentRow,
  "container" | "teamId" | "projectId" | "initiativeId" | "issueId"
>;

function placeColumns(place: DocumentPlace): PlaceColumns {
  return {
    container: place.container,
    teamId: place.container === "team" ? place.teamId : null,
    projectId: place.container === "project" ? place.projectId : null,
    initiativeId: place.container === "initiative" ? place.initiativeId : null,
    issueId: place.container === "issue" ? place.issueId : null,
  };
}

const copyPlace = (root: PlaceColumns): PlaceColumns => ({
  container: root.container,
  teamId: root.teamId,
  projectId: root.projectId,
  initiativeId: root.initiativeId,
  issueId: root.issueId,
});

/** Refuse a place the actor can't put documents in, or that doesn't exist in this workspace. */
async function requirePlace(tx: Tx, actor: Actor, place: PlaceColumns) {
  const ws = actor.workspaceId;
  const missing = () => new CommandError("not_found", "Not found", "place");
  if (place.container === "personal") return;
  if (place.container === "workspace") {
    if (actor.role === "guest")
      throw new CommandError("forbidden", "Guests can't create workspace documents");
    return;
  }
  const exists = async () => {
    if (place.teamId) return actor.workspaceTeamIds.has(place.teamId);
    const table =
      place.projectId !== null
        ? { t: schema.project, id: place.projectId }
        : place.initiativeId !== null
          ? { t: schema.initiative, id: place.initiativeId }
          : place.issueId !== null
            ? { t: schema.issue, id: place.issueId }
            : null;
    if (!table) return false;
    const [row] = await tx
      .select({ id: table.t.id })
      .from(table.t)
      .where(and(eq(table.t.id, table.id), eq(table.t.workspaceId, ws), isNull(table.t.deletedAt)));
    return !!row;
  };
  if (!(await exists())) throw missing();
  const access = await containerAccess(tx, actor, { ...place, workspaceId: ws } as DocumentRow);
  if (access === "none") throw missing();
  if (access !== "edit")
    throw new CommandError("forbidden", "You don't have permission to do this");
}

async function nextSortOrder(tx: Tx, where: ReturnType<typeof and>) {
  const [row] = await tx
    .select({ top: max(schema.document.sortOrder) })
    .from(schema.document)
    .where(where);
  return (row?.top ?? 0) + 1;
}

const insertAction = (d: DocumentRow, syncGroups: string[]): PendingAction => ({
  model: MODELS.document,
  modelId: d.id,
  action: "I",
  syncGroups,
  data: toSyncedDocument(d) as unknown as Record<string, unknown>,
});

const sync = (tx: Tx, ctx: CommandContext, ws: string, actions: PendingAction[]) =>
  appendSyncActions(tx, ws, ctx.principalId, actions, ctx.clientTxId ?? null);

/** Lock a tree's root so concurrent moves and shares of the same tree serialize. */
async function lockRoot(tx: Tx, rootId: string) {
  await tx.execute(sql`select 1 from ${schema.document} where id = ${rootId} for update`);
}

/** New document: a top-level one in `place` (My documents by default), or a page of `parentId`. */
export async function createDocument(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateDocumentInput,
) {
  const data = parse(createDocumentSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const template = data.templateId ? await readableTemplate(tx, actor, data.templateId) : null;
    let values: typeof schema.document.$inferInsert;
    if (data.parentId) {
      const { doc: parent, root } = await requireDocument(tx, actor, data.parentId, "edit");
      await lockRoot(tx, root.id);
      const problem = documentDepthProblem(parent.depth, 0);
      if (problem) throw new CommandError("validation", problem, "parentId");
      values = {
        id: data.id,
        workspaceId,
        title: data.title,
        icon: data.icon ?? null,
        parentId: parent.id,
        rootId: root.id,
        depth: parent.depth + 1,
        sortOrder: await nextSortOrder(tx, eq(schema.document.parentId, parent.id)),
        ...copyPlace(root),
        ownerId: root.ownerId,
        creatorId: ctx.principalId,
      };
    } else {
      const place = placeColumns(data.place ?? { container: "personal" });
      await requirePlace(tx, actor, place);
      values = {
        id: data.id,
        workspaceId,
        title: data.title,
        icon: data.icon ?? null,
        parentId: null,
        rootId: data.id,
        depth: 1,
        sortOrder: await nextSortOrder(
          tx,
          and(eq(schema.document.workspaceId, workspaceId), isNull(schema.document.parentId)),
        ),
        ...place,
        ownerId: ctx.principalId,
        creatorId: ctx.principalId,
      };
    }
    if (template) {
      // The template's body becomes the first state of the new body (DOC16); its icon too, unless
      // the document brings its own.
      const body = stripCommentThreads(template.body as JSONContent);
      values.icon = values.icon ?? template.icon;
      values.contentMd = jsonToMarkdown(body);
      await tx
        .insert(schema.richDoc)
        .values({
          name: `document:${data.id}:body`,
          workspaceId,
          state: Buffer.from(jsonToYUpdate(body)),
        })
        .onConflictDoNothing();
    }
    const [row] = await tx.insert(schema.document).values(values).returning();
    if (!row) throw new Error("insert failed");
    const root = row.rootId === row.id ? row : (await requireRoot(tx, row.rootId)).root;
    // The creator follows what they start (DOC13).
    const subscribe = await autoSubscribe(
      tx,
      workspaceId,
      { kind: "document", documentId: row.id },
      [{ userId: ctx.principalId, reason: "creator" }],
    );
    await sync(tx, ctx, workspaceId, [
      insertAction(row, await documentGroups(tx, root)),
      ...subscribe,
    ]);
    return toSyncedDocument(row);
  });
}

async function requireRoot(tx: Tx, rootId: string) {
  const [root] = await tx.select().from(schema.document).where(eq(schema.document.id, rootId));
  if (!root) throw new Error(`document root ${rootId} missing`);
  return { root };
}

/** Rename, change the icon, or reorder among siblings. */
export async function updateDocument(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateDocumentInput,
) {
  const data = parse(updateDocumentSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { doc, root } = await requireDocument(tx, actor, id, "edit");
    const set: Partial<DocumentRow> = {};
    if (data.title !== undefined && data.title !== doc.title) set.title = data.title;
    if (data.icon !== undefined && data.icon !== doc.icon) set.icon = data.icon;
    if (data.sortOrder !== undefined && data.sortOrder !== doc.sortOrder)
      set.sortOrder = data.sortOrder;
    if (Object.keys(set).length === 0) return toSyncedDocument(doc);
    const now = new Date();
    const [next] = await tx
      .update(schema.document)
      .set({ ...set, updatedAt: now })
      .where(eq(schema.document.id, id))
      .returning();
    if (!next) throw new Error("update failed");
    const fresh = next.id === root.id ? next : root;
    await sync(tx, ctx, workspaceId, [
      {
        model: MODELS.document,
        modelId: id,
        action: "U",
        syncGroups: await documentGroups(tx, fresh),
        data: { ...set, updatedAt: now.toISOString() },
      },
    ]);
    return toSyncedDocument(next);
  });
}

/** A page and everything under it, the page first. */
function subtree(rows: DocumentRow[], topId: string): DocumentRow[] {
  const children = new Map<string, DocumentRow[]>();
  for (const r of rows)
    if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  const top = rows.find((r) => r.id === topId);
  if (!top) return [];
  const out = [top];
  for (let i = 0; i < out.length; i++) out.push(...(children.get(out[i]?.id ?? "") ?? []));
  return out;
}

/**
 * Re-parent a page, take it out to the top level, or move a whole tree to another container.
 * Taking a page out makes the mover the owner of the new tree. Moving a tree's root under another
 * tree drops its direct members and link access: the pages now follow their new root.
 */
export async function moveDocument(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: MoveDocumentInput,
) {
  const data = parse(moveDocumentSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { doc, root: oldRoot } = await requireDocument(tx, actor, id, "edit");
    // Moving a whole tree changes who can see it, which only its owner may decide.
    if (doc.id === oldRoot.id) await requireDocument(tx, actor, id, "owner");
    await lockRoot(tx, oldRoot.id);
    const oldGroups = await documentGroups(tx, oldRoot);
    const moving = subtree(await treeRows(tx, oldRoot.id), doc.id);
    const height = Math.max(...moving.map((r) => r.depth)) - doc.depth;

    let parent: DocumentRow | null = null;
    let newRootId: string;
    let place: PlaceColumns;
    let ownerId: string;
    if (data.parentId !== null) {
      const target = await requireDocument(tx, actor, data.parentId, "edit");
      parent = target.doc;
      if (moving.some((r) => r.id === parent?.id))
        throw new CommandError("validation", "A document can't go inside itself", "parentId");
      const problem = documentDepthProblem(parent.depth, height);
      if (problem) throw new CommandError("validation", problem, "parentId");
      if (target.root.id !== oldRoot.id) await lockRoot(tx, target.root.id);
      newRootId = target.root.id;
      place = copyPlace(target.root);
      ownerId = target.root.ownerId;
    } else {
      place = data.place ? placeColumns(data.place) : copyPlace(oldRoot);
      if (data.place) await requirePlace(tx, actor, place);
      ownerId = doc.id === oldRoot.id ? oldRoot.ownerId : ctx.principalId;
      newRootId = doc.id;
    }

    const now = new Date();
    const shift = (parent ? parent.depth + 1 : 1) - doc.depth;
    const ids = moving.map((r) => r.id);
    await tx
      .update(schema.document)
      .set({
        rootId: newRootId,
        depth: sql`${schema.document.depth} + ${shift}`,
        ...place,
        ownerId,
        updatedAt: now,
      })
      .where(inArray(schema.document.id, ids));
    const top: Partial<DocumentRow> = {
      parentId: parent?.id ?? null,
      sortOrder:
        data.parentId && "sortOrder" in data && data.sortOrder !== undefined
          ? data.sortOrder
          : await nextSortOrder(
              tx,
              parent
                ? eq(schema.document.parentId, parent.id)
                : and(
                    eq(schema.document.workspaceId, workspaceId),
                    isNull(schema.document.parentId),
                  ),
            ),
    };
    if (!parent && doc.id !== oldRoot.id) top.linkAccess = "none";
    await tx.update(schema.document).set(top).where(eq(schema.document.id, doc.id));

    const actions: PendingAction[] = [];
    // A former root's members and link access described its old tree; pages follow the new root.
    if (parent && doc.id === oldRoot.id) {
      const members = await tx
        .delete(schema.documentMember)
        .where(eq(schema.documentMember.documentId, doc.id))
        .returning({ id: schema.documentMember.id });
      for (const m of members)
        actions.push({
          model: MODELS.documentMember,
          modelId: m.id,
          action: "D",
          syncGroups: oldGroups,
        });
      await tx
        .update(schema.document)
        .set({ linkAccess: "none" })
        .where(eq(schema.document.id, doc.id));
    }
    const [freshRoot] = await tx
      .select()
      .from(schema.document)
      .where(eq(schema.document.id, newRootId));
    if (!freshRoot) throw new Error("root vanished");
    const newGroups = await documentGroups(tx, freshRoot);
    const dropped = oldGroups.filter((g) => !newGroups.includes(g));
    const rows = await tx.select().from(schema.document).where(inArray(schema.document.id, ids));
    actions.push(...(await treeComments(tx, ids, dropped, "D")));
    for (const r of rows) {
      if (dropped.length)
        actions.push({ model: MODELS.document, modelId: r.id, action: "D", syncGroups: dropped });
      actions.push(insertAction(r, newGroups));
    }
    // Threads follow their pages to the groups that just gained them.
    actions.push(
      ...(await treeComments(
        tx,
        ids,
        newGroups.filter((g) => !oldGroups.includes(g)),
        "I",
      )),
    );
    await sync(tx, ctx, workspaceId, actions);
    const moved = rows.find((r) => r.id === doc.id);
    if (!moved) throw new Error("moved document vanished");
    return toSyncedDocument(moved);
  });
}

/** Soft-delete a page and everything under it; it can be restored for 30 days. */
export async function deleteDocument(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { doc, root } = await requireDocument(tx, actor, id, "edit");
    // Deleting a whole tree takes it away from everyone it's shared with: the owner's call.
    if (doc.id === root.id) await requireDocument(tx, actor, id, "owner");
    await lockRoot(tx, root.id);
    const g = await documentGroups(tx, root);
    const gone = subtree(await treeRows(tx, root.id), doc.id);
    const now = new Date();
    await tx
      .update(schema.document)
      .set({ deletedAt: now, deletedBy: ctx.principalId, updatedAt: now })
      .where(
        inArray(
          schema.document.id,
          gone.map((r) => r.id),
        ),
      );
    await audit(tx, ctx, workspaceId, "document.deleted", { documentId: id, title: doc.title });
    await sync(
      tx,
      ctx,
      workspaceId,
      gone.map((r) => ({ model: MODELS.document, modelId: r.id, action: "D", syncGroups: g })),
    );
  });
}

/**
 * Bring back a deleted page with the pages deleted along with it. A page whose parent is still
 * deleted comes back at the top of its tree's container instead, as the mover's own tree.
 */
export async function restoreDocument(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { doc, root } = await requireDocument(tx, actor, id, "edit", { withDeleted: true });
    if (!doc.deletedAt) return toSyncedDocument(doc);
    if (root.deletedAt && root.id !== doc.id)
      throw new CommandError("conflict", "Restore the document it belongs to first");
    if (doc.parentId) {
      const [parent] = await tx
        .select({ deletedAt: schema.document.deletedAt })
        .from(schema.document)
        .where(eq(schema.document.id, doc.parentId));
      if (parent?.deletedAt)
        throw new CommandError("conflict", "Restore the document it belongs to first");
    }
    await lockRoot(tx, root.id);
    const all = await tx.select().from(schema.document).where(eq(schema.document.rootId, root.id));
    const back = subtree(all, doc.id).filter(
      (r) => r.deletedAt && doc.deletedAt && r.deletedAt.getTime() === doc.deletedAt.getTime(),
    );
    const now = new Date();
    const rows = await tx
      .update(schema.document)
      .set({ deletedAt: null, deletedBy: null, updatedAt: now })
      .where(
        inArray(
          schema.document.id,
          back.map((r) => r.id),
        ),
      )
      .returning();
    const freshRoot = rows.find((r) => r.id === root.id) ?? root;
    const g = await documentGroups(tx, freshRoot);
    await audit(tx, ctx, workspaceId, "document.restored", { documentId: id, title: doc.title });
    await sync(
      tx,
      ctx,
      workspaceId,
      rows.sort((a, b) => a.depth - b.depth).map((r) => insertAction(r, g)),
    );
    const restored = rows.find((r) => r.id === id);
    return toSyncedDocument(restored ?? doc);
  });
}

/** Days a deleted document can be restored before retention removes it (D19). */
export const DOCUMENT_TRASH_DAYS = 30;

/**
 * Remove a deleted page and its pages for good, with their bodies. People's favorites, pins,
 * views, subscriptions and notifications of them cascade in the database; their replicas are told
 * here. Retention calls this (DOC7); there's no user action for it, so no permission check.
 */
export async function purgeDocument(db: Database, workspaceId: string, id: string) {
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .select()
      .from(schema.document)
      .where(and(eq(schema.document.id, id), eq(schema.document.workspaceId, workspaceId)))
      .for("update");
    if (!doc?.deletedAt) return false;
    const all = await tx
      .select()
      .from(schema.document)
      .where(eq(schema.document.rootId, doc.rootId));
    const ids = subtree(all, id).map((r) => r.id);
    const personal = async (
      model: string,
      t:
        | typeof schema.favorite
        | typeof schema.documentPin
        | typeof schema.documentView
        | typeof schema.notification,
    ): Promise<PendingAction[]> =>
      (
        await tx.select({ id: t.id, userId: t.userId }).from(t).where(inArray(t.documentId, ids))
      ).map((r) => ({ model, modelId: r.id, action: "D", syncGroups: [groups.user(r.userId)] }));
    const root = all.find((r) => r.id === doc.rootId);
    const actions = [
      ...(root ? await treeComments(tx, ids, await documentGroups(tx, root), "D") : []),
      ...(await personal(MODELS.favorite, schema.favorite)),
      ...(await personal(MODELS.documentPin, schema.documentPin)),
      ...(await personal(MODELS.documentView, schema.documentView)),
      ...(await personal(MODELS.notification, schema.notification)),
    ];
    await tx.delete(schema.richDoc).where(
      inArray(
        schema.richDoc.name,
        ids.map((d) => `document:${d}:body`),
      ),
    );
    // Pages and everything pointing at them cascade from the foreign keys.
    await tx.delete(schema.document).where(eq(schema.document.id, id));
    await appendSyncActions(tx, workspaceId, null, actions);
    return true;
  });
}

/**
 * Purge documents deleted more than `days` ago, topmost pages only (their pages go with them).
 * Bounded per run; the daily job picks up the rest tomorrow.
 */
export async function purgeDeletedDocuments(
  db: Database,
  opts: { days?: number; workspaceId?: string; batch?: number } = {},
): Promise<number> {
  const before = new Date(Date.now() - (opts.days ?? DOCUMENT_TRASH_DAYS) * 86_400_000);
  const parent = sql`(select p.deleted_at from ${schema.document} p where p.id = ${schema.document.parentId})`;
  const rows = await db
    .select({ id: schema.document.id, workspaceId: schema.document.workspaceId })
    .from(schema.document)
    .where(
      and(
        lt(schema.document.deletedAt, before),
        opts.workspaceId ? eq(schema.document.workspaceId, opts.workspaceId) : undefined,
        // A page deleted with its parent goes when the parent does.
        sql`(${schema.document.parentId} is null or ${parent} is null)`,
      ),
    )
    .limit(opts.batch ?? 200);
  let purged = 0;
  for (const r of rows) if (await purgeDocument(db, r.workspaceId, r.id)) purged++;
  return purged;
}

/** Duplicate a page (not its sub-pages or comments) next to it, copying the body. */
export async function duplicateDocument(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: { id: string },
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { doc, root } = await requireDocument(tx, actor, id, "view");
    const isRoot = doc.id === root.id;
    // A copy of a page stays in its tree (edit needed there); a copy of a tree is the copier's.
    if (!isRoot) await requireDocument(tx, actor, id, "edit");
    const newDocId = parse(createDocumentSchema.pick({ id: true }), input).id;
    const [row] = await tx
      .insert(schema.document)
      .values({
        ...doc,
        id: newDocId,
        title: doc.title ? `${doc.title} (copy)` : "",
        rootId: isRoot ? newDocId : doc.rootId,
        sortOrder: doc.sortOrder + 0.5,
        ownerId: isRoot ? ctx.principalId : doc.ownerId,
        linkAccess: "none",
        publicAccess: "none",
        publishedAt: null,
        publishedBy: null,
        creatorId: ctx.principalId,
        lastEditedAt: null,
        lastEditedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("insert failed");
    if (isRoot && row.container !== "personal") await requirePlace(tx, actor, copyPlace(row));
    // The body is copied without its comment anchors: threads stay with the original (DOC17).
    const [body] = await tx
      .select({ state: schema.richDoc.state })
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${id}:body`));
    if (body)
      await tx
        .insert(schema.richDoc)
        .values({
          name: `document:${newDocId}:body`,
          workspaceId,
          state: Buffer.from(jsonToYUpdate(stripCommentThreads(yStateToJSON(body.state)))),
        })
        .onConflictDoNothing();
    await sync(tx, ctx, workspaceId, [
      insertAction(row, await documentGroups(tx, isRoot ? row : root)),
    ]);
    return toSyncedDocument(row);
  });
}

/**
 * Note that the actor opened a document (the Recent tab). Opening it by link (`viaLink`) is how
 * link access reaches a member (D28): the first such view sends them the tree.
 */
export async function recordDocumentView(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  input: { viaLink?: boolean } = {},
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const viaLink = input.viaLink === true && actor.role !== "guest";
    const found = await loadDocument(tx, workspaceId, documentId);
    if (!found) throw new CommandError("not_found", "Document not found");
    const before = await documentAccessOf(tx, actor, found.root);
    const linkOpens = viaLink && (await effectiveLinkAccess(tx, found.root)) !== "none";
    if (before === "none" && !linkOpens) throw new CommandError("not_found", "Document not found");
    const [prev] = await tx
      .select()
      .from(schema.documentView)
      .where(
        and(
          eq(schema.documentView.userId, ctx.principalId),
          eq(schema.documentView.documentId, documentId),
        ),
      );
    const now = new Date();
    const [row] = prev
      ? await tx
          .update(schema.documentView)
          .set({ viewedAt: now, viaLink: prev.viaLink || linkOpens })
          .where(eq(schema.documentView.id, prev.id))
          .returning()
      : await tx
          .insert(schema.documentView)
          .values({
            id: newId(),
            workspaceId,
            userId: ctx.principalId,
            documentId,
            viewedAt: now,
            viaLink: linkOpens,
          })
          .returning();
    if (!row) throw new Error("view not saved");
    const me = [groups.user(ctx.principalId)];
    const actions: PendingAction[] = [
      {
        model: MODELS.documentView,
        modelId: row.id,
        action: "I",
        syncGroups: me,
        data: toSyncedDocumentView(row) as unknown as Record<string, unknown>,
      },
    ];
    if (before === "none" && linkOpens) {
      actions.push(...(await announceTree(tx, found.root, [ctx.principalId])));
    }
    await sync(tx, ctx, workspaceId, actions);
    return toSyncedDocumentView(row);
  });
}

/** Pin a document to the top of the actor's Documents page. */
export async function pinDocument(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  input: { id: string },
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await requireDocument(tx, actor, documentId, "view");
    const [existing] = await tx
      .select()
      .from(schema.documentPin)
      .where(
        and(
          eq(schema.documentPin.userId, ctx.principalId),
          eq(schema.documentPin.documentId, documentId),
        ),
      );
    if (existing) return toSyncedDocumentPin(existing);
    const [top] = await tx
      .select({ top: max(schema.documentPin.sortOrder) })
      .from(schema.documentPin)
      .where(
        and(
          eq(schema.documentPin.workspaceId, workspaceId),
          eq(schema.documentPin.userId, ctx.principalId),
        ),
      );
    const [row] = await tx
      .insert(schema.documentPin)
      .values({
        id: parse(createDocumentSchema.pick({ id: true }), input).id,
        workspaceId,
        userId: ctx.principalId,
        documentId,
        sortOrder: (top?.top ?? 0) + 1,
      })
      .returning();
    if (!row) throw new Error("insert failed");
    await sync(tx, ctx, workspaceId, [
      {
        model: MODELS.documentPin,
        modelId: row.id,
        action: "I",
        syncGroups: [groups.user(ctx.principalId)],
        data: toSyncedDocumentPin(row) as unknown as Record<string, unknown>,
      },
    ]);
    return toSyncedDocumentPin(row);
  });
}

export async function unpinDocument(ctx: CommandContext, workspaceId: string, documentId: string) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const rows = await tx
      .delete(schema.documentPin)
      .where(
        and(
          eq(schema.documentPin.workspaceId, workspaceId),
          eq(schema.documentPin.userId, ctx.principalId),
          eq(schema.documentPin.documentId, documentId),
        ),
      )
      .returning({ id: schema.documentPin.id });
    await sync(
      tx,
      ctx,
      workspaceId,
      rows.map((r) => ({
        model: MODELS.documentPin,
        modelId: r.id,
        action: "D",
        syncGroups: [groups.user(ctx.principalId)],
      })),
    );
  });
}

/** Reads for the REST API: every live document the actor can open, or their recently deleted. */
export async function listDocuments(
  ctx: CommandContext,
  workspaceId: string,
  opts: { deleted?: boolean } = {},
) {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  if (opts.deleted) {
    // Recently deleted: what the actor deleted or owns, newest first (D19: 30 days).
    const rows = await ctx.db
      .select()
      .from(schema.document)
      .where(
        and(
          eq(schema.document.workspaceId, workspaceId),
          sql`${schema.document.deletedAt} is not null`,
          sql`(${schema.document.deletedBy} = ${actor.principalId} or ${schema.document.ownerId} = ${actor.principalId})`,
        ),
      )
      .orderBy(sql`${schema.document.deletedAt} desc`);
    const tops = rows.filter((r) => !rows.some((p) => p.id === r.parentId));
    return tops.map(toSyncedDocument);
  }
  const roots = [...(await visibleDocumentRootIds(ctx.db, actor))];
  if (roots.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(schema.document)
    .where(and(inArray(schema.document.rootId, roots), isNull(schema.document.deletedAt)));
  return rows.map(toSyncedDocument);
}

/** One document with its markdown body and what the actor may do with it. */
export async function getDocument(ctx: CommandContext, workspaceId: string, id: string) {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const { doc, access } = await requireDocument(ctx.db, actor, id, "view");
  return { document: toSyncedDocument(doc), contentMd: doc.contentMd ?? "", access };
}

/**
 * The document a URL slug's short id names (the last 12 hex characters of its id). Members also
 * get documents shared by link that they haven't opened yet (D28); everyone else only what they
 * can already open, so short ids can't be probed.
 */
export async function resolveDocumentLink(
  ctx: CommandContext,
  workspaceId: string,
  slugId: string,
) {
  const short = slugId.toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(short)) throw new CommandError("not_found", "Document not found");
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const rows = await ctx.db
    .select({ id: schema.document.id })
    .from(schema.document)
    .where(
      and(
        eq(schema.document.workspaceId, workspaceId),
        isNull(schema.document.deletedAt),
        sql`replace(${schema.document.id}::text, '-', '') like ${`%${short}`}`,
      ),
    )
    .limit(2);
  for (const row of rows) {
    const found = await loadDocument(ctx.db, workspaceId, row.id);
    if (!found) continue;
    const access = await documentAccessOf(ctx.db, actor, found.root);
    if (access !== "none") return { id: row.id, viaLink: false };
    if (actor.role !== "guest" && (await effectiveLinkAccess(ctx.db, found.root)) !== "none")
      return { id: row.id, viaLink: true };
  }
  throw new CommandError("not_found", "Document not found");
}

/** Move one of the actor's pins to a new place in their Pinned list. */
export async function updateDocumentPin(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: { sortOrder: number },
) {
  const { sortOrder } = parse(updateDocumentSchema.pick({ sortOrder: true }).required(), input);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const [row] = await tx
      .update(schema.documentPin)
      .set({ sortOrder })
      .where(
        and(
          eq(schema.documentPin.id, id),
          eq(schema.documentPin.workspaceId, workspaceId),
          eq(schema.documentPin.userId, ctx.principalId),
        ),
      )
      .returning();
    if (!row) throw new CommandError("not_found", "Pin not found");
    await sync(tx, ctx, workspaceId, [
      {
        model: MODELS.documentPin,
        modelId: id,
        action: "U",
        syncGroups: [groups.user(ctx.principalId)],
        data: { sortOrder },
      },
    ]);
    return toSyncedDocumentPin(row);
  });
}

/**
 * Markdown import (DOC22): create the pages in My documents, nested as given, in one
 * transaction, each with its markdown as the first body. The client unpacks zips and uploads
 * images first; this only checks the tree (parents come first, at most five levels).
 */
export async function importDocuments(
  ctx: CommandContext,
  workspaceId: string,
  input: ImportDocumentsInput,
): Promise<{ rootIds: string[]; count: number }> {
  const { pages } = parse(importDocumentsSchema, input);
  const depth = new Map<string, number>();
  for (const p of pages) {
    if (depth.has(p.key)) throw new CommandError("validation", "Duplicate page in import", "pages");
    const parentDepth = p.parent === null ? 0 : depth.get(p.parent);
    if (parentDepth === undefined)
      throw new CommandError("validation", "A page's parent must come before it", "pages");
    const problem = documentDepthProblem(parentDepth, 0);
    if (problem) throw new CommandError("validation", problem, "pages");
    depth.set(p.key, parentDepth + 1);
  }
  return ctx.db.transaction(async (tx) => {
    // Each page is created by the ordinary command, as a savepoint of this transaction.
    const inner: CommandContext = { ...ctx, db: tx as unknown as Database };
    const idOf = new Map<string, string>();
    const rootIds: string[] = [];
    for (const p of pages) {
      const id = newId();
      const parentId = p.parent === null ? null : (idOf.get(p.parent) ?? null);
      await createDocument(inner, workspaceId, {
        id,
        title: p.title,
        parentId,
        place: { container: "personal" },
      });
      idOf.set(p.key, id);
      if (!parentId) rootIds.push(id);
      if (!p.markdown.trim()) continue;
      const json = markdownToJSON(p.markdown);
      await tx
        .insert(schema.richDoc)
        .values({
          name: `document:${id}:body`,
          workspaceId,
          state: Buffer.from(jsonToYUpdate(json)),
        })
        .onConflictDoNothing();
      await tx
        .update(schema.document)
        .set({ contentMd: jsonToMarkdown(json) })
        .where(eq(schema.document.id, id));
    }
    return { rootIds, count: pages.length };
  });
}
