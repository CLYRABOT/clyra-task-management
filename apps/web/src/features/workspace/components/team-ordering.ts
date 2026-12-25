import { useMemo } from "react";
import { useMyTeams } from "#/features/issues/index.ts";
import { setPreferences, usePreferences } from "#/shared/lib/theme.ts";
import { moveTeam, orderTeams } from "../lib/team-order.ts";

/** "Your teams" in the person's own order (T13), and a way to change it. */
export function useOrderedTeams(workspaceId: string, principalId: string) {
  const mine = useMyTeams(workspaceId, principalId);
  const order = usePreferences().teamOrder;
  // Retired teams (T11) leave the sidebar; links and search still reach them.
  const teams = useMemo(
    () =>
      orderTeams(
        mine.filter((t) => !t.retiredAt),
        order,
      ),
    [mine, order],
  );
  const move = (id: string, beforeId: string | null) => {
    const ids = teams.map((t) => t.id);
    const here = new Set(ids);
    // The order is one list for all workspaces: keep the other workspaces' part as it was.
    setPreferences({
      teamOrder: [...moveTeam(ids, id, beforeId), ...order.filter((x) => !here.has(x))],
    });
  };
  return { teams, move };
}
