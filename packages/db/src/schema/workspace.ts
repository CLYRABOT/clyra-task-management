import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Supertype of everything that can act: users now, agents and integrations later (design §4.2). */
export const principalKind = pgEnum("principal_kind", ["user", "agent", "integration"]);
export const principal = pgTable("principal", {
  id: uuid("id").primaryKey(),
  kind: principalKind("kind").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const workspace = pgTable("workspace", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  urlKey: text("url_key").notNull().unique(),
  logoUrl: text("logo_url"),
  createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
  /** Gapless, per-workspace sync counter. Incremented inside every write transaction (design §5.3). */
  lastSyncId: bigint("last_sync_id", { mode: "number" }).notNull().default(0),
  /** Last initiative number handed out (I-1, I-2…). */
  initiativeSeq: integer("initiative_seq").notNull().default(0),
  /** Security settings (sign-in methods…), validated by `workspaceSecuritySchema` in @clyra/domain. */
  security: jsonb("security").notNull().default({}),
  /** Feature switches (initiatives…), validated by `workspaceFeaturesSchema` in @clyra/domain. */
  features: jsonb("features").notNull().default({}),
  /** Ordered SLA rules, validated by `slaRulesSchema` in @clyra/domain. */
  slaRules: jsonb("sla_rules").notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const memberRole = pgEnum("member_role", ["owner", "admin", "member", "guest"]);
export const memberStatus = pgEnum("member_status", ["active", "suspended"]);
export const member = pgTable(
  "member",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    /** Suspended members keep their history but lose access, as if they weren't members. */
    status: memberStatus("status").notNull().default("active"),
    suspendedAt: ts("suspended_at"),
    suspendedBy: uuid("suspended_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("member_workspace_principal_uq").on(t.workspaceId, t.principalId)],
);

export const teamJoinPolicy = pgEnum("team_join_policy", ["open", "invite"]);
export const teamPermission = pgEnum("team_permission", ["owners", "members"]);
export const teamMemberRole = pgEnum("team_member_role", ["owner", "member"]);
export const teamSubAccess = pgEnum("team_sub_access", ["restricted", "private"]);

export const team = pgTable(
  "team",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Short uppercase key used in issue identifiers, e.g. ENG → ENG-123. */
    key: text("key").notNull(),
    /** Keys the team had before: old identifiers keep resolving, and nobody else may take them. */
    previousKeys: text("previous_keys").array().notNull().default(sql`'{}'::text[]`),
    /** Parent team (sub-teams, T20). How deep teams nest is capped by a capability. */
    parentId: uuid("parent_id").references((): AnyPgColumn => team.id, { onDelete: "set null" }),
    /** One or two sentences on what the team does, shown on its home page. */
    description: text("description"),
    icon: text("icon"),
    color: text("color"),
    private: boolean("private").notNull().default(false),
    /**
     * A private sub-team (T21): `restricted` lets its parent's members (not guests) see and join it;
     * `private` keeps it to its own members. Unused for public or top-level teams.
     */
    subAccess: teamSubAccess("sub_access").notNull().default("private"),
    /** A sub-team using its parent's workflow states (T22); its own stay for un-nesting. */
    inheritStates: boolean("inherit_states").notNull().default(false),
    /** A sub-team using its parent's estimate settings (T22). */
    inheritEstimates: boolean("inherit_estimates").notNull().default(false),
    issueSeq: integer("issue_seq").notNull().default(0),
    /** IANA zone the team's calendar runs in: cycles start and end at local midnight. */
    timeZone: text("time_zone").notNull().default("UTC"),
    cyclesEnabled: boolean("cycles_enabled").notNull().default(false),
    cycleDurationWeeks: integer("cycle_duration_weeks").notNull().default(2),
    /** 0 Sunday … 6 Saturday. */
    cycleStartDay: integer("cycle_start_day").notNull().default(1),
    cycleCooldownWeeks: integer("cycle_cooldown_weeks").notNull().default(0),
    cycleUpcomingCount: integer("cycle_upcoming_count").notNull().default(2),
    cycleAutoAddStarted: boolean("cycle_auto_add_started").notNull().default(false),
    cycleAutoAddCompleted: boolean("cycle_auto_add_completed").notNull().default(false),
    /** Taking an unstarted issue out of a cycle by hand sends it back to Backlog. */
    cycleRemoveToBacklog: boolean("cycle_remove_to_backlog").notNull().default(false),
    /** Close the parent once every sub-issue is closed (at least one completed). */
    autoCloseParent: boolean("auto_close_parent").notNull().default(false),
    /** Close a parent's open sub-issues when the parent is completed or canceled. */
    autoCloseChildren: boolean("auto_close_children").notNull().default(false),
    /** Last cycle number handed out, so numbers (and /cycle/N links) are never reused. */
    cycleSeq: integer("cycle_seq").notNull().default(0),
    /** Who may join without being added: `open` (any member, public teams only) or `invite`. */
    joinPolicy: teamJoinPolicy("join_policy").notNull().default("open"),
    /** Who may add and remove team members besides team owners and workspace admins. */
    memberManage: teamPermission("member_manage").notNull().default("members"),
    /** Who may change workflow, labels and cycles besides team owners and workspace admins. */
    settingsManage: teamPermission("settings_manage").notNull().default("members"),
    /** Documents (DOC12): whether the team's documents may be opened by workspace link at all. */
    docLinkSharing: boolean("doc_link_sharing").notNull().default(true),
    /** Who may change link access on the team's documents: team owners, or any member who edits. */
    docLinkSharers: teamPermission("doc_link_sharers").notNull().default("members"),
    /** Retired (T11): read-only, out of the sidebar and pickers, still reachable by link. */
    retiredAt: ts("retired_at"),
    /** Soft delete (T10): hidden everywhere, restorable for 30 days, then purged. */
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("team_workspace_key_uq").on(t.workspaceId, t.key),
    index("team_parent_idx").on(t.parentId),
  ],
);

export const teamMember = pgTable(
  "team_member",
  {
    // Own id so sync actions can address the row (sync_action.model_id is a uuid).
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => principal.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
    /** Team owners manage the team's identity, access and members (Batch 3 T1). */
    role: teamMemberRole("role").notNull().default("member"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("team_member_team_principal_uq").on(t.teamId, t.principalId)],
);

/** What a pinned team resource points at. */
export const teamResourceKind = pgEnum("team_resource_kind", ["link", "issue", "project"]);

/** A link, issue or project pinned to a team's home page (Batch 3 T14). */
export const teamResource = pgTable(
  "team_resource",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    kind: teamResourceKind("kind").notNull(),
    /** For links: the address and an optional label. */
    url: text("url"),
    title: text("title"),
    /** Issue or project ids are plain uuids; a deleted target just hides the pin. */
    targetId: uuid("target_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => principal.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("team_resource_team_idx").on(t.teamId),
    uniqueIndex("team_resource_target_uq").on(t.teamId, t.targetId),
  ],
);

/** A "move all issues to another team" run (Batch 3 T12): the job reports progress here. */
export const teamIssueMove = pgTable(
  "team_issue_move",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    fromTeamId: uuid("from_team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    toTeamId: uuid("to_team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    /** The job moves issues as this person, so their access is checked issue by issue. */
    requestedBy: uuid("requested_by").notNull(),
    /** running → done, or failed with an error. */
    status: text("status").notNull().default("running"),
    total: integer("total").notNull().default(0),
    moved: integer("moved").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    error: text("error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("team_issue_move_from_idx").on(t.fromTeamId)],
);

export const workflowStateType = pgEnum("workflow_state_type", [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
]);
export const workflowState = pgTable(
  "workflow_state",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: workflowStateType("type").notNull(),
    color: text("color").notNull(),
    position: integer("position").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("workflow_state_team_idx").on(t.teamId)],
);

export const invitationStatus = pgEnum("invitation_status", [
  "pending",
  "accepted",
  "revoked",
  "expired",
]);
export const invitation = pgTable(
  "invitation",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    /** Set when someone was picked by username: the invitation is for this account. */
    userId: uuid("user_id").references(() => user.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    invitedBy: uuid("invited_by").references(() => principal.id, { onDelete: "set null" }),
    /** Teams the invitee joins on accepting, besides the public ones members join anyway. */
    teamIds: uuid("team_ids").array().notNull().default(sql`'{}'::uuid[]`),
    tokenHash: text("token_hash").notNull(),
    status: invitationStatus("status").notNull().default("pending"),
    /** False when the inviter was shown the link: opening it then doesn't prove the address. */
    emailed: boolean("emailed").notNull().default(true),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("invitation_pending_email_uq")
      .on(t.workspaceId, t.email)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** Append-only change log consumed by clients (design §5.3). */
export const syncAction = pgTable(
  "sync_action",
  {
    workspaceId: uuid("workspace_id").notNull(),
    syncId: bigint("sync_id", { mode: "number" }).notNull(),
    model: text("model").notNull(),
    modelId: uuid("model_id").notNull(),
    action: char("action", { length: 1 }).notNull(),
    syncGroups: text("sync_groups").array().notNull(),
    data: jsonb("data"),
    actorId: uuid("actor_id"),
    clientTxId: uuid("client_tx_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.syncId] })],
);

/** Exactly-once processing of client transactions. */
export const clientTransaction = pgTable(
  "client_transaction",
  {
    workspaceId: uuid("workspace_id").notNull(),
    clientTxId: uuid("client_tx_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    syncId: bigint("sync_id", { mode: "number" }).notNull(),
    /** What the server answered, returned again when the client retries (exactly-once). */
    result: jsonb("result"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.clientTxId] })],
);
