/**
 * Personal data: rows only their owner sees, synced to the `user:{id}` group (ADR-0011).
 * Favorites and reminders live here; notifications are in notification.ts.
 */
import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { cycle } from "./cycle.ts";
import { document } from "./document.ts";
import { initiative } from "./initiative.ts";
import { issue } from "./issue.ts";
import { project } from "./project.ts";
import { view } from "./view.ts";
import { principal, team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A named group of favorites in the sidebar. */
export const favoriteFolder = pgTable(
  "favorite_folder",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Shares one order with the top-level favorites: folders and favorites interleave. */
    sortOrder: doublePrecision("sort_order").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("favorite_folder_user_idx").on(t.workspaceId, t.userId)],
);

/**
 * What a favorite points at. Entities have a foreign key each (exactly one is set); team views
 * add `view`; workspace pages (My issues, Projects…) have no target, only `view`.
 */
export const favoriteKind = pgEnum("favorite_kind", [
  "issue",
  "project",
  "initiative",
  "cycle",
  "team_issues",
  "page",
  "document",
  "view",
]);

export const favorite = pgTable(
  "favorite",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => favoriteFolder.id, { onDelete: "set null" }),
    sortOrder: doublePrecision("sort_order").notNull(),
    kind: favoriteKind("kind").notNull(),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    initiativeId: uuid("initiative_id").references(() => initiative.id, { onDelete: "cascade" }),
    cycleId: uuid("cycle_id").references(() => cycle.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => team.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    viewId: uuid("view_id").references(() => view.id, { onDelete: "cascade" }),
    /** team_issues: all · active · backlog. page: my_issues · projects · initiatives. */
    view: text("view"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("favorite_user_idx").on(t.workspaceId, t.userId),
    // One favorite per thing per person (the target is whichever id is set, plus the view).
    uniqueIndex("favorite_target_uq").on(
      t.workspaceId,
      t.userId,
      t.kind,
      // Pages have no target id; a sentinel keeps them unique too (NULLs never collide).
      sql`coalesce(${t.issueId}, ${t.projectId}, ${t.initiativeId}, ${t.cycleId}, ${t.teamId}, ${t.documentId}, ${t.viewId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`coalesce(${t.view}, '')`,
    ),
    check(
      "favorite_target_ck",
      sql`num_nonnulls(${t.issueId}, ${t.projectId}, ${t.initiativeId}, ${t.cycleId}, ${t.teamId}, ${t.documentId}, ${t.viewId}) = case when ${t.kind} = 'page' then 0 else 1 end`,
    ),
  ],
);

/**
 * "Remind me" on an issue or a document (exactly one is set), one per person per thing. The
 * worker's `reminders.fire` job turns a due reminder into an inbox notification and deletes it.
 */
export const reminder = pgTable(
  "reminder",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    remindAt: ts("remind_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("reminder_user_idx").on(t.workspaceId, t.userId),
    // The fire job scans for what's due.
    index("reminder_due_idx").on(t.remindAt),
    index("reminder_issue_idx").on(t.issueId).where(sql`${t.issueId} is not null`),
    index("reminder_document_idx").on(t.documentId).where(sql`${t.documentId} is not null`),
    uniqueIndex("reminder_target_uq").on(t.userId, sql`coalesce(${t.issueId}, ${t.documentId})`),
    check("reminder_target_ck", sql`num_nonnulls(${t.issueId}, ${t.documentId}) = 1`),
  ],
);
