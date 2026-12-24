import type { ApiKeyView, CreateApiKeyInput } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export const apiKeysQuery = (workspaceId: string, all: boolean) =>
  queryOptions({
    queryKey: ["workspace-api-keys", workspaceId, all],
    queryFn: () =>
      api<{ keys: ApiKeyView[] }>(
        `/api/v1/workspaces/${workspaceId}/api-keys${all ? "?all=1" : ""}`,
      ).then((r) => r.keys),
  });

export const createApiKey = (workspaceId: string, input: CreateApiKeyInput) =>
  api<{ key: ApiKeyView; secret: string }>(`/api/v1/workspaces/${workspaceId}/api-keys`, {
    method: "POST",
    body: input,
  });

export const revokeApiKey = (workspaceId: string, keyId: string) =>
  api<{ ok: true }>(`/api/v1/workspaces/${workspaceId}/api-keys/${keyId}`, { method: "DELETE" });
