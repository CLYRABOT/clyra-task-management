import { bigint, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { issue } from "./issue.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * An uploaded file (image or attachment) used in an issue's rich text. The bytes live in the file
 * store under `id`; this row holds what's needed to authorize and serve them: only people who can
 * see the issue can download its files.
 */
export const attachment = pgTable(
  "attachment",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issue.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id"),
    /** File name as uploaded (sanitized), shown and used for downloads. */
    name: text("name").notNull(),
    /** Detected for images; as declared otherwise (non-images are always served as downloads). */
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("attachment_issue_idx").on(t.issueId)],
);
