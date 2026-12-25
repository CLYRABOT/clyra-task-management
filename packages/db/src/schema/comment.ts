import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { document } from "./document.ts";
import { issue } from "./issue.ts";
import { tsvector } from "./search.ts";

/**
 * A comment on an issue or a document (DOC17: exactly one is set). Threads are one level deep: a
 * reply points at the thread's first comment (`parent_id`), never at another reply. Deleting the
 * first comment deletes its replies.
 */
export const comment = pgTable(
  "comment",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    issueId: uuid("issue_id").references(() => issue.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => document.id, { onDelete: "cascade" }),
    /** An inline thread's first comment: the text it was made on, shown if that text goes. */
    anchorText: text("anchor_text"),
    parentId: uuid("parent_id").references((): AnyPgColumn => comment.id, {
      onDelete: "cascade",
    }),
    userId: uuid("user_id").notNull(),
    /** Rich text as Tiptap JSON (the source of truth), checked against the shared schema. */
    body: jsonb("body").notNull(),
    /** Markdown derived from `body`, for search, email and the API. */
    bodyMarkdown: text("body_markdown").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when the author changed the text after posting. */
    editedAt: timestamp("edited_at", { withTimezone: true }),
    /** Thread state, kept on the thread's first comment only. A new reply reopens it. */
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedById: uuid("resolved_by_id"),
    /** Full-text search (S3): comments find the issue they're on. */
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`to_tsvector('simple', coalesce(body_markdown, ''))`,
    ),
  },
  (t) => [
    index("comment_issue_idx").on(t.issueId, t.createdAt),
    index("comment_search_idx").using("gin", t.searchVector),
    index("comment_parent_idx").on(t.parentId),
    index("comment_document_idx").on(t.documentId, t.createdAt),
    check("comment_target_ck", sql`num_nonnulls(${t.issueId}, ${t.documentId}) = 1`),
  ],
);

/** An emoji reaction on a comment: one per person per emoji. */
export const commentReaction = pgTable(
  "comment_reaction",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    /** Denormalized from the comment, so reactions go with their issue or document in sync. */
    issueId: uuid("issue_id"),
    documentId: uuid("document_id"),
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comment.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("comment_reaction_uq").on(t.commentId, t.userId, t.emoji),
    index("comment_reaction_issue_idx").on(t.issueId),
    index("comment_reaction_document_idx").on(t.documentId),
  ],
);
