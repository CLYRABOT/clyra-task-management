import { sql } from "drizzle-orm";
import {
  check,
  date,
  doublePrecision,
  index,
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
import { principal, team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectStatus = pgEnum("project_status", [
  "backlog",
  "planned",
  "started",
  "paused",
  "completed",
  "canceled",
]);

/** How precise a planned date is; the date is the first day of its period. */
export const dateResolution = pgEnum("date_resolution", [
  "day",
  "month",
  "quarter",
  "half",
  "year",
]);

/** A project: shared by one or more teams (project_team), made of issues and milestones. */
export const project = pgTable(
  "project",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    summary: text("summary"),
    /** Markdown copy of the description; the rich document (rich_doc) is the source of truth. */
    description: text("description"),
    /** An emoji, or `icon:<name>` from the app's icon set. */
    icon: text("icon"),
    color: text("color"),
    status: projectStatus("status").notNull().default("backlog"),
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low (as for issues). */
    priority: smallint("priority").notNull().default(0),
    leadId: uuid("lead_id").references(() => principal.id, { onDelete: "set null" }),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    startDate: date("start_date", { mode: "string" }),
    startDateResolution: dateResolution("start_date_resolution"),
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
    // Names are unique among a workspace's live projects, ignoring case.
    uniqueIndex("project_workspace_name_uq")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    index("project_workspace_idx").on(t.workspaceId),
    check(
      "project_start_resolution",
      sql`(${t.startDate} is null) = (${t.startDateResolution} is null)`,
    ),
    check(
      "project_target_resolution",
      sql`(${t.targetDate} is null) = (${t.targetDateResolution} is null)`,
    ),
  ],
);

/** The teams a project belongs to. Visibility follows them: you see a project if you see one. */
export const projectTeam = pgTable(
  "project_team",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.teamId] }),
    index("project_team_team_idx").on(t.teamId),
  ],
);

export const projectMember = pgTable(
  "project_member",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** Labels for projects; a separate set from issue labels. */
export const projectLabel = pgTable(
  "project_label",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    description: text("description"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("project_label_name_uq").on(t.workspaceId, sql`lower(${t.name})`)],
);

export const projectLabelLink = pgTable(
  "project_label_link",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => projectLabel.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.labelId] }),
    index("project_label_link_label_idx").on(t.labelId),
  ],
);

/** A checkpoint inside a project; issues can be grouped under one. */
export const projectMilestone = pgTable(
  "project_milestone",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    targetDate: date("target_date", { mode: "string" }),
    targetDateResolution: dateResolution("target_date_resolution"),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("project_milestone_project_idx").on(t.projectId),
    check(
      "project_milestone_target_resolution",
      sql`(${t.targetDate} is null) = (${t.targetDateResolution} is null)`,
    ),
  ],
);

/** "`project_id` is blocked by `blocked_by_id`". No loops (checked under a lock). */
export const projectDependency = pgTable(
  "project_dependency",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    blockedById: uuid("blocked_by_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("project_dependency_uq").on(t.projectId, t.blockedById),
    index("project_dependency_blocked_by_idx").on(t.blockedById),
    check("project_dependency_not_self", sql`${t.projectId} <> ${t.blockedById}`),
  ],
);

export const projectHealth = pgEnum("project_health", ["on_track", "at_risk", "off_track"]);

/** A status report on a project: its health and a short write-up. The latest one sets the health. */
export const projectUpdate = pgTable(
  "project_update",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    health: projectHealth("health").notNull(),
    /** Rich text as Tiptap JSON (the source of truth), checked against the shared schema. */
    body: jsonb("body").notNull(),
    bodyMarkdown: text("body_markdown").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    editedAt: ts("edited_at"),
  },
  (t) => [index("project_update_project_idx").on(t.projectId, t.createdAt)],
);

/** An emoji reaction on a project update: one per person per emoji. */
export const projectUpdateReaction = pgTable(
  "project_update_reaction",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    /** Denormalized from the update, so reactions travel with their project in sync. */
    projectId: uuid("project_id").notNull(),
    updateId: uuid("update_id")
      .notNull()
      .references(() => projectUpdate.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("project_update_reaction_uq").on(t.updateId, t.userId, t.emoji),
    index("project_update_reaction_project_idx").on(t.projectId),
  ],
);

/** A project's activity feed: one row per change, with field-level from/to. */
export const projectHistory = pgTable(
  "project_history",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id"),
    kind: text("kind").notNull(),
    /** { field: { from, to } } */
    changes: jsonb("changes").notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("project_history_project_idx").on(t.projectId, t.createdAt)],
);
