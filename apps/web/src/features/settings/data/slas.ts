import type { SlaRule, UpdateSlaSettingsInput, WorkWeek } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type SlaSettings = { enabled: boolean; workWeek: WorkWeek; rules: SlaRule[] };

export const slaSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace-slas", workspaceId],
    queryFn: () => api<SlaSettings>(`/api/v1/workspaces/${workspaceId}/slas`),
  });

export const updateSlaSettings = (workspaceId: string, patch: UpdateSlaSettingsInput) =>
  api<SlaSettings>(`/api/v1/workspaces/${workspaceId}/slas`, { method: "PATCH", body: patch });

export const saveSlaRules = (workspaceId: string, rules: SlaRule[]) =>
  api<SlaSettings>(`/api/v1/workspaces/${workspaceId}/slas/rules`, { method: "PUT", body: rules });
