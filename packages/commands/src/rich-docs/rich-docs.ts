import { type Database, schema } from "@clyra/db";
import { mentionedUserIds, parseRichDocName, type RichDocRef, yStateToJSON } from "@clyra/richtext";
import { and, eq, isNull, sql } from "drizzle-orm";
import { notifiable } from "../comments/index.ts";
import { documentAccessOf, documentGroups, loadDocument } from "../document-access/index.ts";
import { noteDocumentEdit } from "../document-versions/index.ts";
import type { Who } from "../shared/access.ts";
import { autoSubscribe } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { MODELS } from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { can, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";

/**
 * Writes for collaborative documents (design §5.6). The collab service calls these: it holds the
 * live Yjs documents and persists them here, so rich text follows the single write path too.
 */

export type RichDocAccess = { workspaceId: string; canWrite: boolean };

/**
 * Whether `principalId` may open a document (an issue's or a project's description), and edit it.
 * Null when its owner doesn't exist, is deleted, or isn't visible to them (one answer for all
 * three, so the editor can't be used to probe for ids).
 */
export async function richDocAccess(
  db: Database,
  principalId: Who,
  ref: Pick<RichDocRef, "kind" | "id">,
): Promise<RichDocAccess | null> {
  if (ref.kind === "project") return projectDocAccess(db, principalId, ref.id);
  if (ref.kind === "initiative") return initiativeDocAccess(db, principalId, ref.id);
  if (ref.kind === "document") return documentBodyAccess(db, principalId, ref.id);
  const issueId = ref.id;
  const [issue] = await db
    .select({ workspaceId: schema.issue.workspaceId, teamId: schema.issue.teamId })
    .from(schema.issue)
    .where(and(eq(schema.issue.id, issueId), isNull(schema.issue.deletedAt)));
  if (!issue) return null;
  try {
    const actor = await loadActor(db, issue.workspaceId, principalId);
    if (!can(actor, "issue.read", { teamId: issue.teamId })) return null;
    return {
      workspaceId: issue.workspaceId,
      canWrite: can(actor, "issue.write", { teamId: issue.teamId }),
    };
  } catch {
    return null; // not a member of the workspace
  }
}

async function projectDocAccess(
  db: Database,
  principalId: Who,
  projectId: string,
): Promise<RichDocAccess | null> {
  const [project] = await db
    .select({ workspaceId: schema.project.workspaceId })
    .from(schema.project)
    .where(and(eq(schema.project.id, projectId), isNull(schema.project.deletedAt)));
  if (!project) return null;
  const teams = await db
    .select({ teamId: schema.projectTeam.teamId })
    .from(schema.projectTeam)
    .where(eq(schema.projectTeam.projectId, projectId));
  const teamIds = teams.map((t) => t.teamId);
  try {
    const actor = await loadActor(db, project.workspaceId, principalId);
    if (!can(actor, "project.read", { teamIds })) return null;
    return { workspaceId: project.workspaceId, canWrite: can(actor, "project.write", { teamIds }) };
  } catch {
    return null;
  }
}

/** Initiatives: every member but guests may read and edit. */
async function initiativeDocAccess(
  db: Database,
  principalId: Who,
  initiativeId: string,
): Promise<RichDocAccess | null> {
  const [row] = await db
    .select({ workspaceId: schema.initiative.workspaceId })
    .from(schema.initiative)
    .where(and(eq(schema.initiative.id, initiativeId), isNull(schema.initiative.deletedAt)));
  if (!row) return null;
  try {
    const actor = await loadActor(db, row.workspaceId, principalId);
    if (!can(actor, "initiative.read")) return null;
    return { workspaceId: row.workspaceId, canWrite: can(actor, "initiative.write") };
  } catch {
    return null;
  }
}

/** Document bodies: the tree's access (D24). View-only people get a read-only connection. */
async function documentBodyAccess(
  db: Database,
  principalId: Who,
  documentId: string,
): Promise<RichDocAccess | null> {
  const [row] = await db
    .select({ workspaceId: schema.document.workspaceId })
    .from(schema.document)
    .where(and(eq(schema.document.id, documentId), isNull(schema.document.deletedAt)));
  if (!row) return null;
  try {
    const actor = await loadActor(db, row.workspaceId, principalId);
    const found = await loadDocument(db, row.workspaceId, documentId);
    if (!found) return null;
    const access = await documentAccessOf(db, actor, found.root);
    if (access === "none") return null;
    return { workspaceId: row.workspaceId, canWrite: access === "edit" || access === "owner" };
  } catch {
    return null;
  }
}

/** About this many changed characters make an edit worth telling subscribers about (DOC13). */
export const SIGNIFICANT_EDIT_CHARS = 200;
const SIGNIFICANT_EDIT_WINDOW_MS = 30 * 60_000;

/** Characters that differ between two texts: what's left once the common start and end go. */
export function changedChars(a: string, b: string): number {
  let start = 0;
  const min = Math.min(a.length, b.length);
  while (start < min && a[start] === b[start]) start++;
  let end = 0;
  while (end < min - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length - start - end, b.length - start - end);
}

/** Edits closer together than this by the same person update "last edited" only once. */
const LAST_EDITED_EVERY_MS = 60_000;

/** Stamp a page's "last edited" without sending a sync action for every few-second save. */
async function touchDocument(tx: Tx, principalId: string, workspaceId: string, id: string) {
  const found = await loadDocument(tx, workspaceId, id);
  if (!found) return;
  const { doc, root } = found;
  const now = new Date();
  if (
    doc.lastEditedBy === principalId &&
    doc.lastEditedAt &&
    now.getTime() - doc.lastEditedAt.getTime() < LAST_EDITED_EVERY_MS
  )
    return;
  await tx
    .update(schema.document)
    .set({ lastEditedAt: now, lastEditedBy: principalId })
    .where(eq(schema.document.id, id));
  await appendSyncActions(tx, workspaceId, principalId, [
    {
      model: MODELS.document,
      modelId: id,
      action: "U",
      syncGroups: await documentGroups(tx, root),
      data: { lastEditedAt: now.toISOString(), lastEditedBy: principalId },
    },
  ]);
}

/**
 * Write the markdown copy of a document page's body (search, export, the API). Derived data: no
 * permission check and no sync action, since `content_md` isn't synced.
 */
export async function applyDocumentSnapshot(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  markdown: string,
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [doc] = await tx
      .select({
        contentMd: schema.document.contentMd,
        changeChars: schema.document.changeChars,
        changeNotifiedAt: schema.document.changeNotifiedAt,
        lastEditedBy: schema.document.lastEditedBy,
      })
      .from(schema.document)
      .where(and(eq(schema.document.id, documentId), eq(schema.document.workspaceId, workspaceId)))
      .for("update");
    if (!doc) return false;
    const next = markdown === "" ? null : markdown;
    if ((doc.contentMd ?? null) === next) return false;
    // Edits add up until they're significant; subscribers hear at most once per window.
    const total = doc.changeChars + changedChars(doc.contentMd ?? "", markdown);
    const now = new Date();
    const quiet =
      !doc.changeNotifiedAt ||
      now.getTime() - doc.changeNotifiedAt.getTime() >= SIGNIFICANT_EDIT_WINDOW_MS;
    const notify = total >= SIGNIFICANT_EDIT_CHARS && quiet;
    await tx
      .update(schema.document)
      .set({
        contentMd: next,
        changeChars: notify ? 0 : total,
        ...(notify && { changeNotifiedAt: now }),
      })
      .where(eq(schema.document.id, documentId));
    if (notify)
      await emit(tx, workspaceId, doc.lastEditedBy ?? ctx.principalId, [
        { topic: "document.changed", payload: { documentId } },
      ]);
    return true;
  });
}

export async function loadRichDoc(db: Database, name: string): Promise<Uint8Array | null> {
  const [row] = await db
    .select({ state: schema.richDoc.state })
    .from(schema.richDoc)
    .where(eq(schema.richDoc.name, name));
  return row?.state ?? null;
}

/**
 * Create a document from its first state (the issue's markdown, converted) unless one exists, and
 * return whichever state is stored. Two servers opening the same new document at once both end up
 * with the winner's state: seeding twice independently would merge into duplicated content.
 */
export async function seedRichDoc(
  db: Database,
  input: { name: string; workspaceId: string; state: Uint8Array },
): Promise<Uint8Array> {
  await db.insert(schema.richDoc).values(input).onConflictDoNothing();
  const stored = await loadRichDoc(db, input.name);
  if (!stored) throw new Error(`rich doc ${input.name} vanished after seeding`);
  return stored;
}

/**
 * Persist the latest state of a document and queue its markdown snapshot. The collab service only
 * saves for connections it authorized to write; `principalId` is the last editor.
 */
export async function saveRichDoc(
  ctx: CommandContext,
  input: { name: string; workspaceId: string; state: Uint8Array },
): Promise<void> {
  const ref = parseRichDocName(input.name);
  if (!ref) throw new Error(`not a document name: ${input.name}`);
  await ctx.db.transaction(async (tx) => {
    // Read before the upsert: only the mentions this save adds subscribe people.
    const [previous] =
      ref.kind === "issue" || ref.kind === "document"
        ? await tx
            .select({ state: schema.richDoc.state })
            .from(schema.richDoc)
            .where(eq(schema.richDoc.name, input.name))
            .for("update")
        : [];
    await tx
      .insert(schema.richDoc)
      .values({ name: input.name, workspaceId: input.workspaceId, state: input.state })
      .onConflictDoUpdate({
        target: schema.richDoc.name,
        set: { state: input.state, updatedAt: sql`now()` },
      });
    const mentioned =
      ref.kind === "issue"
        ? await subscribeDescriptionMentions(
            tx,
            ctx.principalId,
            input.workspaceId,
            ref.id,
            previous?.state ?? null,
            input.state,
          )
        : ref.kind === "document"
          ? await subscribeDocumentMentions(
              tx,
              ctx.principalId,
              input.workspaceId,
              ref.id,
              previous?.state ?? null,
              input.state,
            )
          : [];
    if (ref.kind === "document") {
      await touchDocument(tx, ctx.principalId, input.workspaceId, ref.id);
      await noteDocumentEdit(tx, ref.id, ctx.principalId);
    }
    await emit(tx, input.workspaceId, ctx.principalId, [
      {
        topic: "richdoc.saved",
        payload: {
          name: input.name,
          ...(ref.kind === "issue" && { issueId: ref.id, mentionedUserIds: mentioned }),
          ...(ref.kind === "document" && { documentId: ref.id, mentionedUserIds: mentioned }),
        },
      },
    ]);
  });
}

/**
 * Subscribe the people newly @mentioned in a document page and return them for the fan-out. Only
 * people who can open the document count: a mention doesn't share it.
 */
async function subscribeDocumentMentions(
  tx: Tx,
  principalId: string,
  workspaceId: string,
  documentId: string,
  before: Uint8Array | null,
  after: Uint8Array,
): Promise<string[]> {
  const old = mentionsIn(before);
  const added = [...mentionsIn(after)].filter((id) => id !== principalId && !old.has(id));
  if (added.length === 0) return [];
  const found = await loadDocument(tx, workspaceId, documentId);
  if (!found) return [];
  const people: string[] = [];
  for (const userId of added) {
    try {
      const actor = await loadActor(tx, workspaceId, userId);
      if ((await documentAccessOf(tx, actor, found.root)) !== "none") people.push(userId);
    } catch {
      // Not a member of the workspace: a stale mention.
    }
  }
  const actions = await autoSubscribe(
    tx,
    workspaceId,
    { kind: "document", documentId },
    people.map((userId) => ({ userId, reason: "mentioned" as const })),
  );
  await appendSyncActions(tx, workspaceId, principalId, actions);
  return people;
}

function mentionsIn(state: Uint8Array | null): Set<string> {
  if (!state) return new Set();
  try {
    return new Set(mentionedUserIds(yStateToJSON(state)));
  } catch {
    // An undecodable state has no readable mentions; the snapshot job reports it.
    return new Set();
  }
}

/**
 * Subscribe the people newly @mentioned in an issue's description, as Linear does, and return
 * them so the notification fan-out can tell them. Only people who can see the issue count.
 */
async function subscribeDescriptionMentions(
  tx: Tx,
  principalId: string,
  workspaceId: string,
  issueId: string,
  before: Uint8Array | null,
  after: Uint8Array,
): Promise<string[]> {
  const old = mentionsIn(before);
  const added = [...mentionsIn(after)].filter((id) => !old.has(id));
  if (added.length === 0) return [];
  const [issue] = await tx
    .select({ teamId: schema.issue.teamId })
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.id, issueId),
        eq(schema.issue.workspaceId, workspaceId),
        isNull(schema.issue.deletedAt),
      ),
    );
  if (!issue) return [];
  const people = await notifiable(tx, workspaceId, principalId, issue.teamId, added);
  const actions = await autoSubscribe(
    tx,
    workspaceId,
    { kind: "issue", issueId },
    people.map((userId) => ({ userId, reason: "mentioned" as const })),
  );
  await appendSyncActions(tx, workspaceId, principalId, actions);
  return people;
}

/**
 * Write the markdown derived from an issue's rich description into `issue.description`, which is
 * what lists, search, email and the API read. Derived data, so no permission check (the edit was
 * checked when it was made), no history entry and no event: the edit itself is the change.
 * Returns whether anything changed.
 */
export async function applyDescriptionSnapshot(
  ctx: CommandContext,
  workspaceId: string,
  issueId: string,
  markdown: string,
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [issue] = await tx
      .select({ teamId: schema.issue.teamId, description: schema.issue.description })
      .from(schema.issue)
      .where(
        and(
          eq(schema.issue.id, issueId),
          eq(schema.issue.workspaceId, workspaceId),
          isNull(schema.issue.deletedAt),
        ),
      )
      .for("update");
    const next = markdown === "" ? null : markdown;
    if (!issue || (issue.description ?? null) === next) return false;
    const now = new Date();
    await tx
      .update(schema.issue)
      .set({ description: next, updatedAt: now })
      .where(eq(schema.issue.id, issueId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.issue,
          modelId: issueId,
          action: "U",
          syncGroups: [groups.team(issue.teamId)],
          data: { description: next, updatedAt: now.toISOString() },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return true;
  });
}
