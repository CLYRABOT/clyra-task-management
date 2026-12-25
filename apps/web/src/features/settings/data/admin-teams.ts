import type { AdminTeamRow } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

/** Every team, private ones included (admins only); the replica holds only the teams you can see. */
export const adminTeamsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["admin-teams", workspaceId],
    queryFn: () =>
      api<{ teams: AdminTeamRow[] }>(`/api/v1/workspaces/${workspaceId}/admin/teams`).then(
        (r) => r.teams,
      ),
  });

/** Soft-deletes the team (T10); access changes, so it goes over REST and sync follows. */
export const deleteTeam = (workspaceId: string, teamId: string, confirmKey: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/delete`, { body: { confirmKey } });

export const restoreTeam = (workspaceId: string, teamId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/restore`, { method: "POST" });

export type TeamIssueMove = {
  id: string;
  status: "running" | "done" | "failed";
  total: number;
  moved: number;
  failed: number;
  error: string | null;
};

/** Starts moving every issue of a team to another (T12); a job does the work. */
export const startIssueMove = (workspaceId: string, teamId: string, toTeamId: string) =>
  api<{ move: TeamIssueMove }>(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/move-issues`, {
    body: { toTeamId },
  }).then((r) => r.move);

export const getIssueMove = (workspaceId: string, moveId: string) =>
  api<{ move: TeamIssueMove }>(`/api/v1/workspaces/${workspaceId}/issue-moves/${moveId}`).then(
    (r) => r.move,
  );
