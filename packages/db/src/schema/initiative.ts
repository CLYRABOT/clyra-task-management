import { sql } from "drizzle-orm";
import {
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { dateResolution, project, projectHealth, projectLabel } from "./project.ts";
import { principal, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const initiativeStatus = pgEnum("initiative_status", [
  "proposed",
  "planned",
  "active",
  "completed",
  "canceled",
]);

/** A company goal that groups projects. Visible to every workspace member except guests. */
export const initiative = pgTable(
  "initiative",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** I-<number>, counted per workspace (workspace.initiative_seq). */
    number: integer("number").notNull(),
    name: text("name").notNull(),
    summary: text("summary"),
    /** Markdown copy of the description; the rich document (rich_doc) is the source of truth. */
    description: text("description"),
    icon: text("icon"),
    color: text("color"),
    status: initiativeStatus("status").notNull().default("planned"),
    priority: smallint("priority").notNull().default(0),
    ownerId: uuid("owner_id").references(() => principal.id, { onDelete: "set null" }),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    targetDate: date("target_date", { mode: "string" }),
    targetDateResolution: dateResolution("target_date_resolution"),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    canceledAt: ts("canceled_at"),
    deletedAt: ts("deleted_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("initiative_workspace_number_uq").on(t.workspaceId, t.number),
    // Names are unique among a workspace's live initiatives, ignoring case.
    uniqueIndex("initiative_workspace_name_uq")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    check(
      "initiative_target_resolution",
      sql`(${t.targetDate} is null) = (${t.targetDateResolution} is null)`,
    ),
  ],
);

/**
 * Nesting: `initiative_id` is a sub-initiative of `parent_id`. An initiative may have several
 * parents; the command layer keeps the graph free of loops and at most five levels deep.
 */
export const initiativeParent = pgTable(
  "initiative_parent",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    initiativeId: uuid("initiative_id")
      .notNull()
      .references(() => initiative.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id")
      .notNull()
      .references(() => initiative.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("initiative_parent_uq").on(t.initiativeId, t.parentId),
    index("initiative_parent_parent_idx").on(t.parentId),
    check("initiative_parent_not_self", sql`${t.initiativeId} <> ${t.parentId}`),
  ],
);

/** A project contributing to an initiative; a project can serve several initiatives. */
export const initiativeProject = pgTable(
  "initiative_project",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    initiativeId: uuid("initiative_id")
      .notNull()
      .references(() => initiative.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("initiative_project_uq").on(t.initiativeId, t.projectId),
    index("initiative_project_project_idx").on(t.projectId),
  ],
);

/** Labels on an initiative. Initiatives share the workspace's project labels. */
export const initiativeLabelLink = pgTable(
  "initiative_label_link",
  {
    initiativeId: uuid("initiative_id")
      .notNull()
      .references(() => initiative.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => projectLabel.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.initiativeId, t.labelId] }),
    index("initiative_label_link_label_idx").on(t.labelId),
  ],
);

/** A status report on an initiative: its health and a write-up. The latest one sets the health. */
export const initiativeUpdate = pgTable(
  "initiative_update",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    initiativeId: uuid("initiative_id")
      .notNull()
      .references(() => initiative.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    health: projectHealth("health").notNull(),
    /** Rich text as Tiptap JSON (the source of truth), checked against the shared schema. */
    body: jsonb("body").notNull(),
    bodyMarkdown: text("body_markdown").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    editedAt: ts("edited_at"),
  },
  (t) => [index("initiative_update_initiative_idx").on(t.initiativeId, t.createdAt)],
);

/** An emoji reaction on an initiative update: one per person per emoji. */
export const initiativeUpdateReaction = pgTable(
  "initiative_update_reaction",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    /** Denormalized from the update, so an initiative's reactions are found without a join. */
    initiativeId: uuid("initiative_id").notNull(),
    updateId: uuid("update_id")
      .notNull()
      .references(() => initiativeUpdate.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("initiative_update_reaction_uq").on(t.updateId, t.userId, t.emoji),
    index("initiative_update_reaction_initiative_idx").on(t.initiativeId),
  ],
);
