import { api } from "#/shared/lib/api.ts";

/** Team membership goes over REST (it changes sync groups); the rows come back through sync. */
export const addTeamMember = (workspaceId: string, teamId: string, principalId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/members`, {
    method: "POST",
    body: { principalId },
  });

export const removeTeamMember = (workspaceId: string, teamId: string, principalId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/members/${principalId}`, {
    method: "DELETE",
  });

export const setTeamMemberRole = (
  workspaceId: string,
  teamId: string,
  principalId: string,
  role: "owner" | "member",
) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/members/${principalId}`, {
    method: "PATCH",
    body: { role },
  });
