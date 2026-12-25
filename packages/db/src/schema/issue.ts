import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { cycle } from "./cycle.ts";
import { project, projectMilestone } from "./project.ts";
import { tsvector } from "./search.ts";
import { principal, team, workflowState, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const issue = pgTable(
  "issue",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    /** Per-team number from team.issue_seq: ENG-123 → 123. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    stateId: uuid("state_id")
      .notNull()
      .references(() => workflowState.id),
    assigneeId: uuid("assignee_id").references(() => principal.id, { onDelete: "set null" }),
    creatorId: uuid("creator_id").references(() => principal.id, { onDelete: "set null" }),
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
    priority: smallint("priority").notNull().default(0),
    estimate: integer("estimate"),
    parentId: uuid("parent_id").references((): AnyPgColumn => issue.id, { onDelete: "set null" }),
    dueDate: date("due_date", { mode: "string" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "set null" }),
    /** A milestone of `project_id`; cleared whenever the project changes. */
    milestoneId: uuid("milestone_id").references(() => projectMilestone.id, {
      onDelete: "set null",
    }),
    /** A cycle of `team_id`; cleared when the issue moves team. */
    cycleId: uuid("cycle_id").references(() => cycle.id, { onDelete: "set null" }),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    canceledAt: ts("canceled_at"),
    /** The SLA rule that last matched (add or remove), from `workspace.sla_rules`; no FK: rules are JSON. */
    slaRuleId: uuid("sla_rule_id"),
    slaStartedAt: ts("sla_started_at"),
    slaBreachesAt: ts("sla_breaches_at"),
    /** Which SLA notifications went out for the current deadline: 0 none, 1 high risk, 2 breached. */
    slaNotified: smallint("sla_notified").notNull().default(0),
    archivedAt: ts("archived_at"),
    deletedAt: ts("deleted_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    /** Full-text search (S3): title weighted above the description. 'simple' keeps code words. */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(description, '')), 'B')`,
    ),
  },
  (t) => [
    uniqueIndex("issue_team_number_uq").on(t.teamId, t.number),
    index("issue_search_idx").using("gin", t.searchVector),
    index("issue_workspace_idx").on(t.workspaceId),
    index("issue_team_state_idx").on(t.teamId, t.stateId),
    index("issue_assignee_idx").on(t.assigneeId),
    index("issue_parent_idx").on(t.parentId),
    index("issue_project_idx").on(t.projectId),
    index("issue_milestone_idx").on(t.milestoneId),
    index("issue_cycle_idx").on(t.cycleId),
    // The SLA job scans open deadlines every minute.
    index("issue_sla_breaches_idx").on(t.slaBreachesAt).where(sql`${t.slaBreachesAt} is not null`),
    check("issue_not_own_parent", sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
  ],
);

/** Old identifiers keep resolving after an issue moves team (ENG-12 → OPS-40). */
export const issueIdentifierAlias = pgTable(
  "issue_identifier_alias",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    identifier: text("identifier").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("issue_alias_workspace_identifier_uq").on(t.workspaceId, t.identifier)],
);

export const label = pgTable(
  "label",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Null: a workspace label usable by every team. */
    teamId: uuid("team_id").references(() => team.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    description: text("description"),
    /** A label group's labels point at it. Groups are one level deep and same-scope. */
    parentId: uuid("parent_id").references((): AnyPgColumn => label.id, { onDelete: "set null" }),
    /** A group holds labels and is never applied itself; an issue takes at most one of its labels. */
    isGroup: boolean("is_group").notNull().default(false),
    /** Archived: stays on the issues that have it, but can no longer be applied. */
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    // One name per scope, case-insensitive. Workspace labels share the all-zero team slot.
    uniqueIndex("label_scope_name_uq").on(
      t.workspaceId,
      sql`coalesce(${t.teamId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
  ],
);

export const issueLabel = pgTable(
  "issue_label",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => label.id, { onDelete: "cascade" }),
    /** When the label was applied: the labels page shows "Last applied". */
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("issue_label_uq").on(t.issueId, t.labelId),
    index("issue_label_label_idx").on(t.labelId),
  ],
);

export const issueRelationType = pgEnum("issue_relation_type", ["blocks", "related", "duplicate"]);
export const issueRelation = pgTable(
  "issue_relation",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    relatedIssueId: uuid("related_issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    type: issueRelationType("type").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("issue_relation_uq").on(t.issueId, t.relatedIssueId, t.type),
    index("issue_relation_related_idx").on(t.relatedIssueId),
    check("issue_relation_not_self", sql`${t.issueId} <> ${t.relatedIssueId}`),
  ],
);

/** Activity feed and audit trail: one row per mutation, with field-level from/to (design §4.2). */
export const issueHistory = pgTable(
  "issue_history",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id"),
    /** created | updated | moved | deleted | restored | labels | relation */
    kind: text("kind").notNull(),
    /** { field: { from, to } } */
    changes: jsonb("changes").notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("issue_history_issue_idx").on(t.issueId, t.createdAt)],
);
