/**
 * Version history of document bodies (DOC18, D27). Saves note who edited and since when; a
 * version is taken once edits have been pending 30 minutes (at the next save) or the document has
 * been idle for 5 minutes (the `documents.versions` job). Restoring doesn't write the body here:
 * the client applies the old content through collab, so it's an ordinary, undoable edit that
 * reaches everyone, and this module first keeps the current body as a `restore` version.
 */
import { type Database, schema } from "@clyra/db";
import { type DocumentVersion, newId } from "@clyra/domain";
import { type JSONContent, yStateToJSON } from "@clyra/richtext";
import { and, desc, eq, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import { requireDocument } from "../document-access/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { loadActor } from "../shared/policy.ts";

/** Idle time after the last save before the pending edits become a version. */
export const VERSION_IDLE_MS = 5 * 60_000;
/** Longest stretch of continuous editing without a version. */
export const VERSION_MAX_PENDING_MS = 30 * 60_000;
export const VERSION_RETENTION_DAYS = 365;
export const VERSIONS_ALWAYS_KEPT = 50;

const bodyName = (documentId: string) => `document:${documentId}:body`;

type VersionRow = typeof schema.richDocVersion.$inferSelect;

const toVersion = (r: Omit<VersionRow, "state">): DocumentVersion => ({
  id: r.id,
  documentId: r.documentId,
  kind: r.kind,
  authorIds: r.authorIds,
  createdAt: r.createdAt.toISOString(),
});

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Keep the current body as a version and start a new pending stretch. Nothing is stored when the
 * body is what the latest version already holds. Returns the version, if one was written.
 */
export async function snapshotDocumentVersion(
  tx: Tx,
  documentId: string,
  kind: VersionRow["kind"],
  extraAuthors: string[] = [],
): Promise<VersionRow | null> {
  const [doc] = await tx
    .select({
      workspaceId: schema.document.workspaceId,
      authors: schema.document.versionAuthors,
    })
    .from(schema.document)
    .where(eq(schema.document.id, documentId))
    .for("update");
  if (!doc) return null;
  const clear = () =>
    tx
      .update(schema.document)
      .set({ versionPendingSince: null, versionAuthors: [] })
      .where(eq(schema.document.id, documentId));
  const [body] = await tx
    .select({ state: schema.richDoc.state })
    .from(schema.richDoc)
    .where(eq(schema.richDoc.name, bodyName(documentId)));
  if (!body) {
    await clear();
    return null;
  }
  const [latest] = await tx
    .select({ state: schema.richDocVersion.state })
    .from(schema.richDocVersion)
    .where(eq(schema.richDocVersion.documentId, documentId))
    .orderBy(desc(schema.richDocVersion.createdAt))
    .limit(1);
  if (latest && sameBytes(latest.state, body.state)) {
    await clear();
    return null;
  }
  const [row] = await tx
    .insert(schema.richDocVersion)
    .values({
      id: newId(),
      workspaceId: doc.workspaceId,
      name: bodyName(documentId),
      documentId,
      state: body.state,
      kind,
      authorIds: [...new Set([...doc.authors, ...extraAuthors])],
    })
    .returning();
  await clear();
  return row ?? null;
}

/**
 * A save of the body by `principalId`: remember them for the next version, and take one if the
 * edits have gone on for 30 minutes without.
 */
export async function noteDocumentEdit(tx: Tx, documentId: string, principalId: string) {
  const [doc] = await tx
    .update(schema.document)
    .set({
      versionPendingSince: sql`coalesce(${schema.document.versionPendingSince}, now())`,
      versionAuthors: sql`case when ${principalId}::uuid = any(${schema.document.versionAuthors}) then ${schema.document.versionAuthors} else array_append(${schema.document.versionAuthors}, ${principalId}::uuid) end`,
    })
    .where(eq(schema.document.id, documentId))
    .returning({ pendingSince: schema.document.versionPendingSince });
  if (doc?.pendingSince && Date.now() - doc.pendingSince.getTime() >= VERSION_MAX_PENDING_MS)
    await snapshotDocumentVersion(tx, documentId, "auto");
}

/** The job's sweep: documents idle for 5 minutes with edits not in a version yet. */
export async function snapshotIdleDocuments(
  db: Database,
  opts: { idleMs?: number; batch?: number } = {},
): Promise<number> {
  const before = new Date(Date.now() - (opts.idleMs ?? VERSION_IDLE_MS));
  const rows = await db
    .select({ id: schema.document.id })
    .from(schema.document)
    .innerJoin(
      schema.richDoc,
      eq(schema.richDoc.name, sql`'document:' || ${schema.document.id} || ':body'`),
    )
    .where(
      and(isNotNull(schema.document.versionPendingSince), lt(schema.richDoc.updatedAt, before)),
    )
    .limit(opts.batch ?? 200);
  let made = 0;
  for (const r of rows)
    if (await db.transaction((tx) => snapshotDocumentVersion(tx, r.id, "auto"))) made++;
  return made;
}

/** Versions of a document, newest first. Anyone who can open it may look. */
export async function listDocumentVersions(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
): Promise<DocumentVersion[]> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  await requireDocument(ctx.db, actor, documentId, "view");
  const rows = await ctx.db
    .select({
      id: schema.richDocVersion.id,
      workspaceId: schema.richDocVersion.workspaceId,
      name: schema.richDocVersion.name,
      documentId: schema.richDocVersion.documentId,
      kind: schema.richDocVersion.kind,
      authorIds: schema.richDocVersion.authorIds,
      createdAt: schema.richDocVersion.createdAt,
    })
    .from(schema.richDocVersion)
    .where(eq(schema.richDocVersion.documentId, documentId))
    .orderBy(desc(schema.richDocVersion.createdAt));
  return rows.map(toVersion);
}

async function versionOf(db: Tx | Database, documentId: string, versionId: string) {
  const [row] = await db
    .select()
    .from(schema.richDocVersion)
    .where(
      and(
        eq(schema.richDocVersion.id, versionId),
        eq(schema.richDocVersion.documentId, documentId),
      ),
    );
  if (!row) throw new CommandError("not_found", "Version not found");
  return row;
}

/** One version with its body as editor JSON, for the read-only preview. */
export async function getDocumentVersion(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  versionId: string,
): Promise<DocumentVersion & { body: JSONContent }> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  await requireDocument(ctx.db, actor, documentId, "view");
  const row = await versionOf(ctx.db, documentId, versionId);
  return { ...toVersion(row), body: yStateToJSON(row.state) };
}

/**
 * Start restoring a version: keep the current body as a `restore` version (so restoring can be
 * looked back on too) and return the old body for the client to apply. Editors only.
 */
export async function restoreDocumentVersion(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  versionId: string,
): Promise<{ body: JSONContent }> {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await requireDocument(tx, actor, documentId, "edit");
    const row = await versionOf(tx, documentId, versionId);
    await snapshotDocumentVersion(tx, documentId, "restore", [ctx.principalId]);
    return { body: yStateToJSON(row.state) };
  });
}

/** Retention (D27): versions older than a year go, except each document's latest 50. */
export async function pruneDocumentVersions(
  db: Database,
  opts: { days?: number; keep?: number } = {},
): Promise<number> {
  const before = new Date(Date.now() - (opts.days ?? VERSION_RETENTION_DAYS) * 86_400_000);
  const keep = opts.keep ?? VERSIONS_ALWAYS_KEPT;
  const old = await db
    .selectDistinct({ documentId: schema.richDocVersion.documentId })
    .from(schema.richDocVersion)
    .where(lt(schema.richDocVersion.createdAt, before));
  let removed = 0;
  for (const { documentId } of old) {
    const recent = db
      .select({ id: schema.richDocVersion.id })
      .from(schema.richDocVersion)
      .where(eq(schema.richDocVersion.documentId, documentId))
      .orderBy(desc(schema.richDocVersion.createdAt))
      .limit(keep);
    const gone = await db
      .delete(schema.richDocVersion)
      .where(
        and(
          eq(schema.richDocVersion.documentId, documentId),
          lt(schema.richDocVersion.createdAt, before),
          notInArray(schema.richDocVersion.id, recent),
        ),
      )
      .returning({ id: schema.richDocVersion.id });
    removed += gone.length;
  }
  return removed;
}
