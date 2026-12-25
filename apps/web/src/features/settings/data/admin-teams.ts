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
