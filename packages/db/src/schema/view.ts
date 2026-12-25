/**
 * Saved views (Batch 6, V2): a named filter over issues, projects or initiatives plus how the
 * list looks. Personal views sync to their owner's `user:` group, team views to `team:`, and
 * workspace views to the members group `wsm:` (guests don't see them).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { principal, team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const viewScope = pgEnum("view_scope", ["personal", "team", "workspace"]);
export const viewKind = pgEnum("view_kind", ["issue", "project", "initiative"]);

export const view = pgTable(
  "view",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    kind: viewKind("kind").notNull(),
    scope: viewScope("scope").notNull(),
    teamId: uuid("team_id").references(() => team.id, { onDelete: "cascade" }),
    /** Shared views outlive their owner (null until someone takes them over). */
    ownerId: uuid("owner_id").references(() => principal.id, { onDelete: "set null" }),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon"),
    color: text("color"),
    /** A view filter tree (`@clyra/domain` view-filter), checked against `kind` on write. */
    filter: jsonb("filter").notNull(),
    display: jsonb("display").notNull().default({}),
    sortOrder: doublePrecision("sort_order").notNull(),
    /** A team view shown as a tab on the team's issues page (V7), not in the Views lists. */
    contextual: boolean("contextual").notNull().default(false),
    deletedAt: ts("deleted_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("view_workspace_scope_idx").on(t.workspaceId, t.scope),
    index("view_team_idx").on(t.teamId),
    index("view_owner_idx").on(t.ownerId),
    check("view_team_scope", sql`(${t.scope} = 'team') = (${t.teamId} is not null)`),
    // A personal view always has someone to belong to.
    check("view_personal_owner", sql`${t.scope} <> 'personal' or ${t.ownerId} is not null`),
    check("view_contextual_team", sql`not ${t.contextual} or ${t.scope} = 'team'`),
  ],
);

/** Someone following an issue view: issues added to it, or completed or canceled in it (V8). */
export const viewSubscription = pgTable(
  "view_subscription",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    viewId: uuid("view_id")
      .notNull()
      .references(() => view.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    onAdded: boolean("on_added").notNull().default(true),
    onDone: boolean("on_done").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("view_subscription_unique").on(t.viewId, t.userId),
    index("view_subscription_user_idx").on(t.workspaceId, t.userId),
  ],
);
