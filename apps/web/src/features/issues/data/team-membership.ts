import { api } from "#/shared/lib/api.ts";

/** Joining or leaving changes sync groups, so it goes over REST; the rows come back through sync. */
export const joinTeam = (workspaceId: string, teamId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/join`, { method: "POST" });

export const leaveTeam = (workspaceId: string, teamId: string, principalId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/members/${principalId}`, {
    method: "DELETE",
  });

/** Whether someone may join a team on their own (mirrors the server's joinTeam rule). */
export const canSelfJoin = (
  team: { private: boolean; joinPolicy: string },
  role: string,
): boolean => !team.private && team.joinPolicy === "open" && role !== "guest";
