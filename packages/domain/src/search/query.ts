import { z } from "zod";

export const SEARCH_SORTS = ["relevance", "updated", "created"] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** Server search request (S3). At most 500 results, paged 50 at a time by offset. */
export const searchRequestSchema = z.object({
  q: z.string().max(500),
  includeArchived: z.boolean().default(false),
  sort: z.enum(SEARCH_SORTS).default("relevance"),
  cursor: z.coerce.number().int().min(0).max(450).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});
export type SearchRequest = z.input<typeof searchRequestSchema>;

export type IssueSearchHit = {
  id: string;
  identifier: string;
  title: string;
  teamId: string;
  stateId: string;
  stateType: string;
  assigneeId: string | null;
  archivedAt: string | null;
  updatedAt: string;
  createdAt: string;
  /** Where the text matched; comments find the issue they're on. */
  matchedIn: "id" | "title" | "comment";
};

export type ProjectSearchHit = { id: string; name: string; status: string; updatedAt: string };

export type DocumentSearchHit = {
  id: string;
  title: string;
  icon: string | null;
  updatedAt: string;
  /** The title matched, or only the body. */
  matchedIn: "title" | "content";
};

export type SearchResponse = {
  issues: IssueSearchHit[];
  projects: ProjectSearchHit[];
  documents: DocumentSearchHit[];
  nextCursor: number | null;
};
