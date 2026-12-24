import { customType } from "drizzle-orm/pg-core";

/** Postgres full-text vector. Only ever written by generated columns, so read as text. */
export const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});
