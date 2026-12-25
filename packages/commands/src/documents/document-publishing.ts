/**
 * Publishing documents to the web (DOC20, D21). Workspace admins choose who may publish (editors,
 * admins or nobody, with a separate policy for workspace documents) and see every public link.
 * Only a tree every workspace member can see may be published: never personal documents or ones
 * in a private team. A link whose policy is now "nobody", or whose tree stopped being visible to
 * everyone, is paused, not revoked: it works again once that changes.
 */
import { schema } from "@clyra/db";
import {
  canPublishUnder,
  documentSlug,
  type PublicDocument,
  type PublicDocumentLink,
  publishPolicyFor,
  readWorkspaceFeatures,
  updateDocumentSharingSchema,
  type WorkspaceFeatures,
} from "@clyra/domain";
import {
  type JSONContent,
  markdownToJSON,
  stripCommentThreads,
  yStateToJSON,
} from "@clyra/richtext";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import {
  type DocumentRow,
  documentGroups,
  loadDocument,
  requireDocument,
} from "../document-access/index.ts";
import { loadRichDoc } from "../rich-docs/index.ts";
import { requireRole } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS } from "../shared/models.ts";
import { loadActor } from "../shared/policy.ts";
import { appendSyncActions } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

type Db = Tx | CommandContext["db"];

async function workspaceFeatures(db: Db, workspaceId: string, lock = false) {
  const q = db
    .select({ features: schema.workspace.features })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  const [ws] = lock ? await q.for("update") : await q;
  return readWorkspaceFeatures(ws?.features);
}

/** Whether every member of the workspace can see this tree through its container. */
export async function visibleToEveryone(db: Db, root: DocumentRow): Promise<boolean> {
  const publicTeam = async (teamIds: string[]) => {
    if (teamIds.length === 0) return false;
    const rows = await db
      .select({ id: schema.team.id })
      .from(schema.team)
      .where(
        and(
          inArray(schema.team.id, teamIds),
          eq(schema.team.private, false),
          isNull(schema.team.deletedAt),
        ),
      );
    return rows.length > 0;
  };
  switch (root.container) {
    case "workspace":
    case "initiative":
      return true;
    case "team":
      return root.teamId ? publicTeam([root.teamId]) : false;
    case "issue": {
      if (!root.issueId) return false;
      const [issue] = await db
        .select({ teamId: schema.issue.teamId })
        .from(schema.issue)
        .where(and(eq(schema.issue.id, root.issueId), isNull(schema.issue.deletedAt)));
      return issue ? publicTeam([issue.teamId]) : false;
    }
    case "project": {
      if (!root.projectId) return false;
      const rows = await db
        .select({ teamId: schema.projectTeam.teamId })
        .from(schema.projectTeam)
        .where(eq(schema.projectTeam.projectId, root.projectId));
      return publicTeam(rows.map((r) => r.teamId));
    }
    default:
      return false;
  }
}

/** Why a published tree's link doesn't work right now, or null when it does. */
export async function publicLinkPause(
  db: Db,
  root: DocumentRow,
  features?: WorkspaceFeatures,
): Promise<string | null> {
  if (root.publicAccess !== "view") return "Not published";
  if (root.deletedAt) return "Deleted";
  const policy = publishPolicyFor(
    features ?? (await workspaceFeatures(db, root.workspaceId)),
    root.container,
  );
  if (policy === "nobody") return "Publishing is turned off";
  if (!(await visibleToEveryone(db, root))) return "Not visible to every member";
  return null;
}

/** Settings → Documents → Document sharing. Owners and admins; audited. */
export async function updateDocumentSharing(
  ctx: CommandContext,
  workspaceId: string,
  input: unknown,
): Promise<WorkspaceFeatures> {
  const patch = parse(updateDocumentSharingSchema, input);
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const before = await workspaceFeatures(tx, workspaceId, true);
    const after: WorkspaceFeatures = { ...before, ...patch };
    const changed = (["documentPublish", "workspaceDocumentPublish"] as const).filter(
      (k) => before[k] !== after[k],
    );
    if (changed.length === 0) return after;
    await tx
      .update(schema.workspace)
      .set({ features: after, updatedAt: new Date() })
      .where(eq(schema.workspace.id, workspaceId));
    await audit(tx, ctx, workspaceId, "document.sharing_changed", {
      from: Object.fromEntries(changed.map((k) => [k, before[k]])),
      to: Object.fromEntries(changed.map((k) => [k, after[k]])),
    });
    return after;
  });
}

async function setPublic(
  tx: Tx,
  ctx: CommandContext,
  root: DocumentRow,
  on: boolean,
): Promise<DocumentRow> {
  const now = new Date();
  const [next] = await tx
    .update(schema.document)
    .set({
      publicAccess: on ? "view" : "none",
      publishedAt: on ? now : null,
      publishedBy: on ? ctx.principalId : null,
      updatedAt: now,
    })
    .where(eq(schema.document.id, root.id))
    .returning();
  if (!next) throw new Error("update failed");
  await appendSyncActions(
    tx,
    root.workspaceId,
    ctx.principalId,
    [
      {
        model: MODELS.document,
        modelId: root.id,
        action: "U",
        syncGroups: await documentGroups(tx, next),
        data: { publicAccess: next.publicAccess, updatedAt: now.toISOString() },
      },
    ],
    ctx.clientTxId ?? null,
  );
  await audit(tx, ctx, root.workspaceId, on ? "document.published" : "document.unpublished", {
    documentId: root.id,
  });
  return next;
}

async function lockRoot(tx: Tx, id: string) {
  const [root] = await tx
    .select()
    .from(schema.document)
    .where(eq(schema.document.id, id))
    .for("update");
  if (!root) throw new CommandError("not_found", "Document not found");
  return root;
}

/** "Anyone with the link can view": publish a tree to the web, as the policy allows. */
export async function publishDocument(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const found = await requireDocument(tx, actor, id, "edit");
    const root = await lockRoot(tx, found.root.id);
    if (root.publicAccess === "view")
      return {
        publicAccess: root.publicAccess,
        publishedAt: root.publishedAt?.toISOString() ?? null,
      };
    const policy = publishPolicyFor(await workspaceFeatures(tx, workspaceId), root.container);
    if (!canPublishUnder(policy, actor.role, true))
      throw new CommandError(
        "forbidden",
        policy === "nobody"
          ? "Publishing to the web is turned off for these documents"
          : policy === "admins"
            ? "Only workspace admins can publish these documents"
            : "Guests can't publish documents",
      );
    if (!(await visibleToEveryone(tx, root)))
      throw new CommandError(
        "forbidden",
        "Only documents every workspace member can see can be published",
      );
    const next = await setPublic(tx, ctx, root, true);
    return {
      publicAccess: next.publicAccess,
      publishedAt: next.publishedAt?.toISOString() ?? null,
    };
  });
}

/**
 * Stop publishing. Editors of the tree, and workspace admins from the public links list even when
 * they can't open the document (its team went private, say).
 */
export async function unpublishDocument(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const admin = actor.role === "owner" || actor.role === "admin";
    const found = admin
      ? await loadDocument(tx, workspaceId, id, { withDeleted: true })
      : await requireDocument(tx, actor, id, "edit");
    if (!found) throw new CommandError("not_found", "Document not found");
    const root = await lockRoot(tx, found.root.id);
    if (root.publicAccess === "none") return { publicAccess: root.publicAccess };
    const next = await setPublic(tx, ctx, root, false);
    return { publicAccess: next.publicAccess };
  });
}

/** Every published tree of the workspace, newest first, with whether its link works. Admins. */
export async function listPublicDocuments(
  ctx: CommandContext,
  workspaceId: string,
): Promise<PublicDocumentLink[]> {
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin"]);
  const features = await workspaceFeatures(ctx.db, workspaceId);
  const roots = await ctx.db
    .select()
    .from(schema.document)
    .where(
      and(eq(schema.document.workspaceId, workspaceId), eq(schema.document.publicAccess, "view")),
    )
    .orderBy(desc(schema.document.publishedAt));
  const out: PublicDocumentLink[] = [];
  for (const r of roots)
    out.push({
      id: r.id,
      title: r.title,
      icon: r.icon,
      container: r.container,
      publishedBy: r.publishedBy,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      paused: await publicLinkPause(ctx.db, r, features),
    });
  return out;
}

type Json = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
  [k: string]: unknown;
};

/**
 * The body as a visitor may see it: comment anchors dropped, people mentions reduced to their
 * label, and a mention of another document kept as a link only when that document is public too.
 * Issue, project and initiative mentions lead into the workspace, so visitors get only the issue
 * identifier, never a title or a name.
 */
function publicBody(
  json: JSONContent,
  linkOf: (documentId: string) => string | null,
): Record<string, unknown> {
  const walk = (node: Json): Json => {
    if (node.type === "mention")
      return { type: "text", text: `@${String(node.attrs?.label ?? "someone")}` };
    if (node.type === "documentMention") {
      const href = linkOf(String(node.attrs?.id ?? ""));
      return href
        ? {
            type: "text",
            text: String(node.attrs?.label ?? "Document"),
            marks: [{ type: "link", attrs: { href } }],
          }
        : { type: "text", text: "Private document" };
    }
    if (node.type === "entityMention") {
      const kind = String(node.attrs?.kind ?? "issue");
      if (kind === "issue" && /^[A-Z0-9]+-\d+$/.test(String(node.attrs?.label ?? "")))
        return { type: "text", text: String(node.attrs?.label) };
      return { type: "text", text: kind === "project" ? "Private project" : "Private initiative" };
    }
    return node.content ? { ...node, content: node.content.map(walk) } : node;
  };
  return walk(stripCommentThreads(json) as Json) as Record<string, unknown>;
}

/**
 * A page of a published tree for anyone with the link (DOC21). Paused, unpublished, deleted and
 * unknown pages all answer `not_found`, so a link can't tell them apart.
 */
export async function getPublicDocument(
  db: CommandContext["db"],
  workspaceKey: string,
  slugId: string,
): Promise<PublicDocument> {
  const short = slugId.toLowerCase();
  const missing = () => new CommandError("not_found", "Document not found");
  if (!/^[0-9a-f]{12}$/.test(short)) throw missing();
  const [ws] = await db
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(eq(schema.workspace.urlKey, workspaceKey));
  if (!ws) throw missing();
  const rows = await db
    .select({ id: schema.document.id })
    .from(schema.document)
    .where(
      and(
        eq(schema.document.workspaceId, ws.id),
        isNull(schema.document.deletedAt),
        sql`replace(${schema.document.id}::text, '-', '') like ${`%${short}`}`,
      ),
    )
    .limit(2);
  const features = await workspaceFeatures(db, ws.id);
  for (const row of rows) {
    const found = await loadDocument(db, ws.id, row.id);
    if (!found || (await publicLinkPause(db, found.root, features))) continue;
    const { doc } = found;
    const tree = await db
      .select({
        id: schema.document.id,
        title: schema.document.title,
        icon: schema.document.icon,
        parentId: schema.document.parentId,
        sortOrder: schema.document.sortOrder,
      })
      .from(schema.document)
      .where(and(eq(schema.document.rootId, found.root.id), isNull(schema.document.deletedAt)));
    const byId = new Map(tree.map((t) => [t.id, t]));
    const ancestors: PublicDocument["ancestors"] = [];
    for (let at = doc.parentId ? byId.get(doc.parentId) : undefined; at; ) {
      ancestors.unshift({ id: at.id, title: at.title, icon: at.icon });
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    const pages = tree
      .filter((t) => t.parentId === doc.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((t) => ({ id: t.id, title: t.title, icon: t.icon }));

    const state = await loadRichDoc(db, `document:${doc.id}:body`);
    const json = state ? yStateToJSON(state) : markdownToJSON(doc.contentMd ?? "");
    // Mentioned documents outside this tree are linked only when they're public themselves.
    const linkable = new Map<string, string | null>();
    for (const t of tree) linkable.set(t.id, `/${workspaceKey}/document/${documentSlug(t)}`);
    for (const id of documentMentionIds(json)) {
      if (linkable.has(id)) continue;
      const other = await loadDocument(db, ws.id, id);
      linkable.set(
        id,
        other && !(await publicLinkPause(db, other.root, features))
          ? `/${workspaceKey}/document/${documentSlug(other.doc)}`
          : null,
      );
    }
    return {
      id: doc.id,
      title: doc.title,
      icon: doc.icon,
      body: publicBody(json, (id) => linkable.get(id) ?? null),
      ancestors,
      pages,
      updatedAt: (doc.lastEditedAt ?? doc.updatedAt).toISOString(),
    };
  }
  throw missing();
}

function documentMentionIds(json: JSONContent): string[] {
  const out = new Set<string>();
  const walk = (n: JSONContent) => {
    if (n.type === "documentMention" && typeof n.attrs?.id === "string") out.add(n.attrs.id);
    for (const c of n.content ?? []) walk(c);
  };
  walk(json);
  return [...out];
}
