/**
 * Documents (Batch 4, ADR-0013): schemas, synced shapes and the access rule shared by the browser
 * and the server. Access lives on the root of each tree; pages resolve it through `rootId`.
 */
import { z } from "zod";
import { TEAM_PERMISSIONS } from "../issue/index.ts";
import { docBodySchema } from "../shared/doc.ts";

export const DOCUMENT_CONTAINERS = [
  "personal",
  "workspace",
  "team",
  "project",
  "initiative",
  "issue",
] as const;
export type DocumentContainer = (typeof DOCUMENT_CONTAINERS)[number];
export const DOCUMENT_LINK_ACCESS = ["none", "view", "edit"] as const;
export type DocumentLinkAccess = (typeof DOCUMENT_LINK_ACCESS)[number];
export const DOCUMENT_MEMBER_ROLES = ["editor", "viewer"] as const;
export type DocumentMemberRole = (typeof DOCUMENT_MEMBER_ROLES)[number];
/** Levels a document tree may have, counting the top one. */
export const MAX_DOCUMENT_DEPTH = 5;

const title = z.string().trim().max(255, "At most 255 characters");
const icon = z.string().trim().min(1).max(32).nullable();

/** Where a document lives: the container and, for team/project/initiative/issue, which one. */
export const documentPlaceSchema = z.discriminatedUnion("container", [
  z.object({ container: z.literal("personal") }),
  z.object({ container: z.literal("workspace") }),
  z.object({ container: z.literal("team"), teamId: z.uuid() }),
  z.object({ container: z.literal("project"), projectId: z.uuid() }),
  z.object({ container: z.literal("initiative"), initiativeId: z.uuid() }),
  z.object({ container: z.literal("issue"), issueId: z.uuid() }),
]);
export type DocumentPlace = z.infer<typeof documentPlaceSchema>;

export const createDocumentSchema = z.object({
  id: z.uuid(),
  title: title.default(""),
  icon: icon.optional(),
  /** A sub-page of this document; its tree decides the place, so `place` is ignored. */
  parentId: z.uuid().nullable().optional(),
  /** Where a top-level document goes; personal ("My documents") when left out. */
  place: documentPlaceSchema.optional(),
  /** Start from this template's body (and icon, when none is given) (DOC16). */
  templateId: z.uuid().nullish(),
});
export type CreateDocumentInput = z.input<typeof createDocumentSchema>;

export const updateDocumentSchema = z
  .object({ title, icon, sortOrder: z.number().finite() })
  .partial();
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

/** Set a parent (becoming its page), or take it out to the top of `place`. */
export const moveDocumentSchema = z.union([
  z.object({ parentId: z.uuid(), sortOrder: z.number().finite().optional() }),
  z.object({ parentId: z.null(), place: documentPlaceSchema.optional() }),
]);
export type MoveDocumentInput = z.infer<typeof moveDocumentSchema>;

export const shareDocumentSchema = z.object({
  principalId: z.uuid(),
  /** Null removes the person. */
  role: z.enum(DOCUMENT_MEMBER_ROLES).nullable(),
});
export type ShareDocumentInput = z.infer<typeof shareDocumentSchema>;

/** Subscribe someone (yourself or a teammate) to a document, or unsubscribe them. */
export const documentSubscriberSchema = z.object({ userId: z.uuid(), subscribed: z.boolean() });
export type DocumentSubscriberInput = z.infer<typeof documentSubscriberSchema>;

export const documentLinkAccessSchema = z.object({ linkAccess: z.enum(DOCUMENT_LINK_ACCESS) });

export type SyncedDocument = {
  id: string;
  workspaceId: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  rootId: string;
  depth: number;
  sortOrder: number;
  container: DocumentContainer;
  teamId: string | null;
  projectId: string | null;
  initiativeId: string | null;
  issueId: string | null;
  ownerId: string;
  linkAccess: DocumentLinkAccess;
  publicAccess: "none" | "view";
  creatorId: string | null;
  lastEditedAt: string | null;
  lastEditedBy: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SyncedDocumentMember = {
  id: string;
  workspaceId: string;
  documentId: string;
  principalId: string;
  role: DocumentMemberRole;
};

export type SyncedDocumentView = {
  id: string;
  workspaceId: string;
  userId: string;
  documentId: string;
  viewedAt: string;
  viaLink: boolean;
};

export type SyncedDocumentPin = {
  id: string;
  workspaceId: string;
  userId: string;
  documentId: string;
  sortOrder: number;
};

export type DocumentAccess = "owner" | "edit" | "view" | "none";
const RANK: Record<DocumentAccess, number> = { none: 0, view: 1, edit: 2, owner: 3 };
const best = (a: DocumentAccess, b: DocumentAccess) => (RANK[b] > RANK[a] ? b : a);

export interface DocumentAccessContext {
  /** The viewer's workspace role; null when they aren't an active member. */
  role: "owner" | "admin" | "member" | "guest" | null;
  /** The viewer's direct role on the tree, if shared with them. */
  memberRole?: DocumentMemberRole | null;
  /**
   * What the container gives the viewer, worked out by the caller from team, project, initiative or
   * issue visibility: edit when they can see it, none otherwise. Unused for personal and workspace.
   */
  containerAccess?: "edit" | "view" | "none";
  /** They opened the document by link before (a `document_view` with `via_link`). */
  openedByLink?: boolean;
}

/**
 * What someone may do with a document tree, from its root (D24, D28). Owner: everything. A
 * direct member: their role. The container: workspace documents are editable by every member but
 * guests; other containers follow the caller's visibility check. Link access applies to members who
 * opened the link, never to guests.
 */
export function documentAccess(
  root: { container: DocumentContainer; ownerId: string; linkAccess: DocumentLinkAccess },
  viewerId: string,
  ctx: DocumentAccessContext,
): DocumentAccess {
  if (!ctx.role) return "none";
  if (root.ownerId === viewerId) return "owner";
  let access: DocumentAccess = "none";
  if (ctx.memberRole) access = best(access, ctx.memberRole === "editor" ? "edit" : "view");
  if (root.container === "workspace" && ctx.role !== "guest") access = best(access, "edit");
  else if (root.container !== "personal" && root.container !== "workspace")
    access = best(access, ctx.containerAccess ?? "none");
  if (ctx.openedByLink && ctx.role !== "guest" && root.linkAccess !== "none")
    access = best(access, root.linkAccess);
  return access;
}

/** Why a subtree of `height` levels can't go under a page at `parentDepth`, or null. */
export function documentDepthProblem(parentDepth: number, height: number): string | null {
  return parentDepth + 1 + height > MAX_DOCUMENT_DEPTH
    ? `Documents nest at most ${MAX_DOCUMENT_DEPTH} levels deep`
    : null;
}

/** "Q3 planning" → "q3-planning-1a2b3c4d": a readable URL that still finds the document by id. */
export function documentSlug(doc: { id: string; title: string }): string {
  const words = doc.title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const short = doc.id.replace(/-/g, "").slice(-12);
  return words ? `${words}-${short}` : short;
}

/** The short id at the end of a document slug. */
export function documentSlugId(slug: string): string {
  return slug.slice(slug.lastIndexOf("-") + 1);
}

/** A document template (DOC16): the workspace's when `teamId` is null, else that team's. */
export type DocumentTemplate = {
  id: string;
  workspaceId: string;
  teamId: string | null;
  name: string;
  icon: string | null;
  body: Record<string, unknown>;
  creatorId: string | null;
  createdAt: string;
  updatedAt: string;
};

const templateName = z
  .string()
  .trim()
  .min(1, "Give the template a name")
  .max(80, "At most 80 characters");

export const createDocumentTemplateSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid().nullable().default(null),
  name: templateName,
  icon: icon.optional(),
  body: docBodySchema,
});
export type CreateDocumentTemplateInput = z.input<typeof createDocumentTemplateSchema>;

export const updateDocumentTemplateSchema = z
  .object({ name: templateName, icon, body: docBodySchema })
  .partial();
export type UpdateDocumentTemplateInput = z.input<typeof updateDocumentTemplateSchema>;

/** A saved version of a document body (DOC18). */
export type DocumentVersion = {
  id: string;
  documentId: string;
  /** `auto`: taken while editing; `restore`: the body just before a restore; `import`: before an import. */
  kind: "auto" | "restore" | "import";
  /** Who edited since the version before. */
  authorIds: string[];
  createdAt: string;
};

/** A published document, for Settings → Documents → Public links (DOC20). */
export type PublicDocumentLink = {
  id: string;
  title: string;
  icon: string | null;
  container: DocumentPlace["container"];
  publishedBy: string | null;
  publishedAt: string | null;
  /** Why the link doesn't work right now (policy or visibility), or null when it does. */
  paused: string | null;
};

/** What an anonymous visitor gets for a published page (DOC21): no people, no workspace data. */
export type PublicDocument = {
  id: string;
  title: string;
  icon: string | null;
  /** Editor JSON, with comment anchors, mentions and links to private documents taken out. */
  body: Record<string, unknown>;
  /** The pages above this one in the published tree, root first. */
  ancestors: { id: string; title: string; icon: string | null }[];
  pages: { id: string; title: string; icon: string | null }[];
  updatedAt: string;
};

/** Team settings → Access & permissions → documents (DOC12). A field left out keeps its value. */
export const teamDocumentSharingSchema = z.object({
  docLinkSharing: z.boolean().optional(),
  docLinkSharers: z.enum(TEAM_PERMISSIONS).optional(),
});
export type TeamDocumentSharingInput = z.infer<typeof teamDocumentSharingSchema>;

/** Most pages one import may create (DOC22), and the longest markdown body each may bring. */
export const MAX_IMPORT_PAGES = 500;
export const MAX_IMPORT_MARKDOWN = 100_000;

/**
 * Markdown import (DOC22): pages in creation order, each naming its parent by `key` (an earlier
 * page) or none for a new top-level document in My documents.
 */
export const importDocumentsSchema = z.object({
  pages: z
    .array(
      z.object({
        key: z.string().min(1).max(1000),
        parent: z.string().min(1).max(1000).nullable(),
        title,
        markdown: z.string().max(MAX_IMPORT_MARKDOWN),
      }),
    )
    .min(1, "Nothing to import")
    .max(MAX_IMPORT_PAGES, `At most ${MAX_IMPORT_PAGES} pages per import`),
});
export type ImportDocumentsInput = z.infer<typeof importDocumentsSchema>;
