import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * The workspace audit log (design §12). Written inside the transaction of the command that did the
 * thing, served over REST to owners, and never put on the sync stream.
 */
export const auditEntry = pgTable(
  "audit_entry",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** One of AUDIT_EVENT_TYPES in @clyra/domain, e.g. "member.suspended". */
    type: text("type").notNull(),
    actorId: uuid("actor_id").references(() => user.id, { onDelete: "set null" }),
    /** user · system · api_key. */
    actorKind: text("actor_kind").notNull().default("user"),
    ip: text("ip"),
    /** Filled only when a GeoIP database is configured (later). */
    country: text("country"),
    userAgent: text("user_agent"),
    authMethod: text("auth_method"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    // UUIDv7 ids sort by time, so the log pages by id.
    index("audit_entry_workspace_idx").on(t.workspaceId, t.id.desc()),
    index("audit_entry_type_idx").on(t.workspaceId, t.type),
    index("audit_entry_created_idx").on(t.createdAt),
  ],
);
