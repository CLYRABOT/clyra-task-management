import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type LabelUsage = { labelId: string; count: number; lastAppliedAt: string | null };

// Not "me…": the root route watches every query whose key starts with "me".
export const labelUsageQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["label-usage", workspaceId],
    queryFn: () =>
      api<{ issueLabels: LabelUsage[]; projectLabels: LabelUsage[] }>(
        `/api/v1/workspaces/${workspaceId}/labels/usage`,
      ),
    staleTime: 15_000,
  });
