import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type SessionRow = {
  id: string;
  current: boolean;
  label: string;
  browser: string | null;
  os: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastActiveAt: string;
};

export const sessionsQuery = queryOptions({
  queryKey: ["my-sessions"],
  queryFn: () => api<{ sessions: SessionRow[] }>("/api/v1/me/sessions").then((r) => r.sessions),
});

export const revokeSession = (id: string) => api(`/api/v1/me/sessions/${id}`, { method: "DELETE" });

export const revokeOtherSessions = () =>
  api<{ revoked: number }>("/api/v1/me/sessions/revoke-others", { method: "POST" });
