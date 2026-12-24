import { customType, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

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
