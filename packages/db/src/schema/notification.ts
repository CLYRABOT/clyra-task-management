/**
 * Who hears about what (ADR-0011): subscriptions to issues, projects and initiatives, and the
 * per-team "notify me when…" settings. Both are personal rows, synced to the owner's `user:`
 * group. Notifications themselves follow in this file.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { initiative } from "./initiative.ts";
import { issue } from "./issue.ts";
import { project } from "./project.ts";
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
    uniqueIndex("subscription_target_uq").on(
      t.userId,
      sql`coalesce(${t.issueId}, ${t.projectId}, ${t.initiativeId})`,
    ),
    check(
      "subscription_target_ck",
      sql`num_nonnulls(${t.issueId}, ${t.projectId}, ${t.initiativeId}) = 1`,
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
