import type { SearchResponse, SearchSort } from "@clyra/domain";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type ServerSearch = { q: string; includeArchived: boolean; sort: SearchSort };

/** Server full-text search (S3): descriptions, comments, archived issues, projects. */
export const serverSearchQuery = (workspaceId: string, s: ServerSearch) =>
  queryOptions({
    queryKey: ["workspace-search", workspaceId, s],
    enabled: s.q.trim().length > 0,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams({ q: s.q, sort: s.sort });
      if (s.includeArchived) params.set("include_archived", "1");
      return api<SearchResponse>(`/api/v1/workspaces/${workspaceId}/search?${params}`);
    },
  });
