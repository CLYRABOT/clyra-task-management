import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { issue } from "./issue.ts";

/** An emoji reaction on an issue: one per person per emoji. */
export const issueReaction = pgTable(
  "issue_reaction",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    /** The emoji character itself (e.g. "✅"), so clients render it without a lookup table. */
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("issue_reaction_uq").on(t.issueId, t.userId, t.emoji),
    index("issue_reaction_issue_idx").on(t.issueId),
  ],
);
