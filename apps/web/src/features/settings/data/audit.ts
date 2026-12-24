import type { AuditEntryView, AuditEventType } from "@clyra/domain";
import { infiniteQueryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type AuditFilter = { type: AuditEventType | "all"; hideAuth: boolean };

type Page = { entries: AuditEntryView[]; nextCursor: string | null };

export const auditQuery = (workspaceId: string, filter: AuditFilter) =>
  infiniteQueryOptions({
    queryKey: ["workspace-audit", workspaceId, filter],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "50" });
      if (filter.type !== "all") params.set("types", filter.type);
      if (filter.hideAuth) params.set("hideAuth", "1");
      if (pageParam) params.set("cursor", pageParam);
      return api<Page>(`/api/v1/workspaces/${workspaceId}/audit?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
