import { canCreateTeam, type TeamCreation } from "@clyra/domain";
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

/** "Join or create a team", or just "Join a team" when only admins create them (T5). */
export const joinTeamLabel = (workspace: {
  role: string;
  features: { teamCreation: TeamCreation };
}): string =>
  canCreateTeam(workspace.role, workspace.features) ? "Join or create a team" : "Join a team";

/** Retire (T11) and restore a team; the team row change comes back through sync. */
export const retireTeam = (workspaceId: string, teamId: string, openIssues: "cancel" | "keep") =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/retire`, { body: { openIssues } });

/** Sub-teams (T20–T22): parent, visibility to the parent's members, inheritance. */
export const setTeamParent = (workspaceId: string, teamId: string, parentId: string | null) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/parent`, { body: { parentId } });

export const setTeamSubAccess = (
  workspaceId: string,
  teamId: string,
  subAccess: "restricted" | "private",
) => api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/sub-access`, { body: { subAccess } });

export const setTeamInheritance = (
  workspaceId: string,
  teamId: string,
  flags: { inheritStates?: boolean; inheritEstimates?: boolean },
) => api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/inheritance`, { body: flags });

export const unretireTeam = (workspaceId: string, teamId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/unretire`, { method: "POST" });
