import { sql } from "drizzle-orm";
import { customType, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { document } from "./document.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/**
 * Collaborative rich text (design §5.6): the Yjs document state of one editor, e.g. an issue's
 * description. Only the collab service reads and writes it. Everything else (lists, search, email,
 * the API) reads the markdown copy a worker job derives into the parent row.
 */
export const richDoc = pgTable(
  "rich_doc",
  {
    /** `<kind>:<id>:<field>`, e.g. `issue:0190…:description`. Also the collab document name. */
    name: text("name").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    state: bytea("state").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("rich_doc_workspace_idx").on(t.workspaceId)],
);

export const richDocVersionKind = pgEnum("rich_doc_version_kind", ["auto", "restore", "import"]);

/**
 * A saved version of a document body (DOC18, D27): taken after 5 idle minutes following edits, at
 * most every 30 minutes while editing goes on (`auto`), just before a restore (`restore`), and
 * before an import replaces the body (`import`). Kept a year; the last 50 always stay.
 */
export const richDocVersion = pgTable(
  "rich_doc_version",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    /** The rich doc it's a version of, e.g. `document:<id>:body`. */
    name: text("name").notNull(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    state: bytea("state").notNull(),
    kind: richDocVersionKind("kind").notNull().default("auto"),
    /** Who edited since the version before it. */
    authorIds: uuid("author_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("rich_doc_version_document_idx").on(t.documentId, t.createdAt)],
);
