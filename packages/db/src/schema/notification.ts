/**
 * Who hears about what (ADR-0011): subscriptions to issues, projects and initiatives, and the
 * per-team "notify me when…" settings. Both are personal rows, synced to the owner's `user:`
 * group. Notifications (the inbox) are personal too; the worker's fan-out writes them.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { comment } from "./comment.ts";
import { document } from "./document.ts";
import { initiative, initiativeUpdate } from "./initiative.ts";
import { issue } from "./issue.ts";
import { project, projectUpdate } from "./project.ts";
import { principal, team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const subscriptionReason = pgEnum("subscription_reason", [
  "creator",
  "assignee",
  "mentioned",
  "commenter",
  "lead",
  "manual",
]);

/**
 * A person following an issue, project or initiative (exactly one is set). `active = false`
 * records an explicit unsubscribe, so being mentioned again doesn't re-subscribe them.
 */
export const subscription = pgTable(
  "subscription",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    initiativeId: uuid("initiative_id").references(() => initiative.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    reason: subscriptionReason("reason").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("subscription_user_idx").on(t.workspaceId, t.userId),
    // Fan-out reads "who follows this issue/project/initiative".
    index("subscription_issue_idx").on(t.issueId).where(sql`${t.issueId} is not null`),
    index("subscription_project_idx").on(t.projectId).where(sql`${t.projectId} is not null`),
    index("subscription_initiative_idx")
      .on(t.initiativeId)
      .where(sql`${t.initiativeId} is not null`),
    index("subscription_document_idx").on(t.documentId).where(sql`${t.documentId} is not null`),
    uniqueIndex("subscription_target_uq").on(
      t.userId,
      sql`coalesce(${t.issueId}, ${t.projectId}, ${t.initiativeId}, ${t.documentId})`,
    ),
    check(
      "subscription_target_ck",
      sql`num_nonnulls(${t.issueId}, ${t.projectId}, ${t.initiativeId}, ${t.documentId}) = 1`,
    ),
  ],
);

/** A person's team-wide notification settings (the team header's bell menu). */
export const teamNotificationSetting = pgTable(
  "team_notification_setting",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    /** Notify when an issue is created in or moved to the team. */
    issueAdded: boolean("issue_added").notNull().default(false),
    /** Notify when one of the team's issues is completed or canceled. */
    issueDone: boolean("issue_done").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("team_notification_setting_uq").on(t.userId, t.teamId),
    // Fan-out reads "who wants to hear about this team".
    index("team_notification_setting_team_idx").on(t.teamId),
  ],
);

export const notificationType = pgEnum("notification_type", [
  "issue_assigned",
  "issue_mentioned",
  "issue_comment",
  "issue_comment_reply",
  "issue_status",
  "issue_priority_urgent",
  "team_issue_added",
  "team_issue_done",
  "project_update",
  "initiative_update",
  "reminder",
  "document_comment",
  "document_comment_reply",
  "document_mentioned",
  "document_shared",
  "document_changed",
  "issue_sla_high_risk",
  "issue_sla_breached",
]);

/**
 * One inbox entry for one person. Written by the worker's fan-out (one per person per outbox
 * event, which the unique key enforces so job retries are harmless). Comment and update refs are
 * set null, not cascaded, when those rows go: a cascade would delete without a sync action.
 */
export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => principal.id, { onDelete: "set null" }),
    type: notificationType("type").notNull(),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").references(() => comment.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    initiativeId: uuid("initiative_id").references(() => initiative.id, { onDelete: "cascade" }),
    projectUpdateId: uuid("project_update_id").references(() => projectUpdate.id, {
      onDelete: "set null",
    }),
    initiativeUpdateId: uuid("initiative_update_id").references(() => initiativeUpdate.id, {
      onDelete: "set null",
    }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    /** Facts for the text, e.g. a status change's from/to state ids. */
    data: jsonb("data").notNull().default({}),
    sourceEventId: uuid("source_event_id").notNull(),
    readAt: ts("read_at"),
    snoozedUntil: ts("snoozed_until"),
    /** Set by the email job (it never sends a notification twice). */
    emailedAt: ts("emailed_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("notification_user_idx").on(t.userId, t.createdAt.desc()),
    uniqueIndex("notification_source_uq").on(t.sourceEventId, t.userId),
    index("notification_issue_idx").on(t.issueId).where(sql`${t.issueId} is not null`),
    // Parents delete or null these rows: each foreign key needs an index to find them.
    index("notification_workspace_idx").on(t.workspaceId),
    index("notification_comment_idx").on(t.commentId).where(sql`${t.commentId} is not null`),
    index("notification_project_idx").on(t.projectId).where(sql`${t.projectId} is not null`),
    index("notification_initiative_idx")
      .on(t.initiativeId)
      .where(sql`${t.initiativeId} is not null`),
    index("notification_project_update_idx")
      .on(t.projectUpdateId)
      .where(sql`${t.projectUpdateId} is not null`),
    index("notification_initiative_update_idx")
      .on(t.initiativeUpdateId)
      .where(sql`${t.initiativeUpdateId} is not null`),
    index("notification_document_idx").on(t.documentId).where(sql`${t.documentId} is not null`),
    // The age pass of the daily prune.
    index("notification_created_idx").on(t.createdAt),
  ],
);
