import { getTableColumns } from "drizzle-orm";
import { comment } from "./schema/comment.ts";
import { issue } from "./schema/issue.ts";

/** Every column but the search vector, for bulk reads (bootstrap) that never need it. */
const without = <T extends Record<string, unknown>>(cols: T) => {
  const { searchVector: _, ...rest } = cols as T & { searchVector: unknown };
  return rest as Omit<T, "searchVector">;
};

export const issueColumns = without(getTableColumns(issue));
export const commentColumns = without(getTableColumns(comment));
