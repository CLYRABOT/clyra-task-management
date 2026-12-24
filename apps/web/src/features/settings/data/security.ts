import type { WorkspaceSecurity } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export const securityQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace-security", workspaceId],
    queryFn: () =>
      api<{ security: WorkspaceSecurity }>(`/api/v1/workspaces/${workspaceId}/security`).then(
        (r) => r.security,
      ),
  });

export const updateSecurity = (workspaceId: string, patch: Partial<WorkspaceSecurity>) =>
  api<{ security: WorkspaceSecurity }>(`/api/v1/workspaces/${workspaceId}/security`, {
    method: "PATCH",
    body: patch,
  }).then((r) => r.security);
