import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Personal API keys (ADR-0012 addendum). A key acts as its owner inside one workspace, capped by
 * its scope and optional team list. Only a SHA-256 of the secret is stored: the secret is shown
 * once, at creation. Keys are served over REST and never put on the sync stream.
 */
export const apiKey = pgTable(
  "api_key",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** read · write · admin. */
    scope: text("scope").notNull(),
    /** Null means every team the owner can see. */
    teamIds: uuid("team_ids").array(),
    /** Hex SHA-256 of the whole secret. */
    tokenHash: text("token_hash").notNull().unique(),
    /** The first characters of the secret, so people can tell keys apart. */
    prefix: text("prefix").notNull(),
    expiresAt: ts("expires_at"),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("api_key_owner_idx").on(t.workspaceId, t.principalId)],
);
