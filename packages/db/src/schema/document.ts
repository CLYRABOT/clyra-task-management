/**
 * Documents (Batch 4, ADR-0013). A document belongs to one container and may have sub-pages up to
 * five levels deep. Access lives on the root of each tree: container, owner, members, link and
 * public access are read from the root, and every page points at it through `root_id`.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { initiative } from "./initiative.ts";
import { issue } from "./issue.ts";
import { project } from "./project.ts";
import { principal, team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const documentContainer = pgEnum("document_container", [
  "personal",
  "workspace",
  "team",
  "project",
  "initiative",
  "issue",
]);
export const documentLinkAccess = pgEnum("document_link_access", ["none", "view", "edit"]);
export const documentPublicAccess = pgEnum("document_public_access", ["none", "view"]);
export const documentMemberRole = pgEnum("document_member_role", ["editor", "viewer"]);

export const document = pgTable(
  "document",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    /** An emoji, or null for the default page icon. */
    icon: text("icon"),
    parentId: uuid("parent_id").references((): AnyPgColumn => document.id, {
      onDelete: "cascade",
    }),
    /** The top of this page's tree (itself for a root): access is read from there. */
    rootId: uuid("root_id").notNull(),
    /** 1 for a root, up to 5. */
    depth: integer("depth").notNull().default(1),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    // Container and access: meaningful on roots; pages copy the container for cheap filtering.
    container: documentContainer("container").notNull(),
    teamId: uuid("team_id").references(() => team.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    initiativeId: uuid("initiative_id").references(() => initiative.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => principal.id),
    linkAccess: documentLinkAccess("link_access").notNull().default("none"),
    publicAccess: documentPublicAccess("public_access").notNull().default("none"),
    publishedAt: ts("published_at"),
    publishedBy: uuid("published_by").references(() => principal.id, { onDelete: "set null" }),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    /** Markdown copy of the body, written by the worker; search and export read it. */
    contentMd: text("content_md"),
    lastEditedAt: ts("last_edited_at"),
    lastEditedBy: uuid("last_edited_by").references(() => principal.id, { onDelete: "set null" }),
    /** Characters changed since subscribers were last told (DOC13: about 200 is significant). */
    changeChars: integer("change_chars").notNull().default(0),
    /** When subscribers were last told about an edit; at most one such notice per 30 minutes. */
    changeNotifiedAt: ts("change_notified_at"),
    /** Version history (DOC18): the first edit not in a version yet, and who has edited since. */
    versionPendingSince: ts("version_pending_since"),
    versionAuthors: uuid("version_authors").array().notNull().default(sql`'{}'::uuid[]`),
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => principal.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("document_workspace_idx").on(t.workspaceId),
    index("document_root_idx").on(t.rootId),
    index("document_parent_idx").on(t.parentId),
    index("document_team_idx").on(t.teamId).where(sql`${t.teamId} is not null`),
    index("document_project_idx").on(t.projectId).where(sql`${t.projectId} is not null`),
    index("document_initiative_idx").on(t.initiativeId).where(sql`${t.initiativeId} is not null`),
    index("document_issue_idx").on(t.issueId).where(sql`${t.issueId} is not null`),
    check("document_depth_ck", sql`${t.depth} between 1 and 5`),
    // The container names which foreign key is set (none for personal and workspace).
    check(
      "document_container_ck",
      sql`(case ${t.container}
        when 'team' then ${t.teamId} is not null
        when 'project' then ${t.projectId} is not null
        when 'initiative' then ${t.initiativeId} is not null
        when 'issue' then ${t.issueId} is not null
        else true end)
      and num_nonnulls(${t.teamId}, ${t.projectId}, ${t.initiativeId}, ${t.issueId}) <= 1`,
    ),
  ],
);

/** People a document tree is shared with directly (rows point at roots). */
export const documentMember = pgTable(
  "document_member",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    role: documentMemberRole("role").notNull().default("editor"),
    addedBy: uuid("added_by").references(() => principal.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("document_member_uq").on(t.documentId, t.principalId),
    index("document_member_principal_idx").on(t.principalId),
  ],
);

/** When someone last opened a document (Recent tab); `via_link` grants link access (D28). */
export const documentView = pgTable(
  "document_view",
  {
    // Own id so sync actions can address the row.
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    viewedAt: ts("viewed_at").notNull().defaultNow(),
    viaLink: boolean("via_link").notNull().default(false),
  },
  (t) => [
    uniqueIndex("document_view_uq").on(t.userId, t.documentId),
    index("document_view_document_idx").on(t.documentId),
  ],
);

/** Documents a person pinned to the top of their Documents page. */
export const documentPin = pgTable(
  "document_pin",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("document_pin_uq").on(t.userId, t.documentId)],
);

/**
 * A starting body for new documents (DOC16): the workspace's (no team) or one team's. The body is
 * Tiptap JSON checked against the shared schema; it's copied into a new document's rich doc.
 */
export const documentTemplate = pgTable(
  "document_template",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => team.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon"),
    body: jsonb("body").notNull(),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("document_template_workspace_idx").on(t.workspaceId, t.teamId)],
);
