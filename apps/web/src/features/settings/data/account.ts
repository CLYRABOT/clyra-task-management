import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export const usernameCheckQuery = (username: string) =>
  queryOptions({
    queryKey: ["username-available", username],
    queryFn: () =>
      api<{ username: string; available: boolean }>(
        `/api/v1/me/username-available?username=${encodeURIComponent(username)}`,
      ),
    staleTime: 10_000,
    retry: false,
  });

export const saveUsername = (username: string) =>
  api<{ username: string }>("/api/v1/me/username", { method: "PATCH", body: { username } });

export const leaveWorkspace = (workspaceId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/leave`, { method: "POST" });
