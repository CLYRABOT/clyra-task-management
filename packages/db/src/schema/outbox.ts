import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Domain events for side effects (notifications, webhooks, …), written by commands in the same
 * transaction as the change they describe, so an event exists exactly when its change committed.
 * The worker's relay turns each event into pg-boss jobs and stamps `relayed_at` in one transaction.
 * Ids are UUIDv7, so ordering by id is ordering by time.
 */
export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    topic: text("topic").notNull(),
    actorId: uuid("actor_id"),
    payload: jsonb("payload").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    relayedAt: ts("relayed_at"),
  },
  (t) => [
    // The relay only ever scans the unrelayed tail.
    index("outbox_pending_idx").on(t.id).where(sql`${t.relayedAt} is null`),
    index("outbox_relayed_at_idx").on(t.relayedAt),
  ],
);
