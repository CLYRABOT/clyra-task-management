import type { SyncedLabel, SyncedTeam, SyncedUser, SyncedWorkflowState } from "@clyra/domain";
import { useMemo } from "react";
import { useAllWorkflowStates, useLabelsByIssue, useTeams, useUsers } from "../data/hooks.ts";

/** Id → row maps a list/board needs to render many issues without a hook per cell. */
export type IssueLookups = {
  teams: Map<string, SyncedTeam>;
  states: Map<string, SyncedWorkflowState>;
  statesByTeam: Map<string, SyncedWorkflowState[]>;
  users: Map<string, SyncedUser>;
  labelsByIssue: Map<string, SyncedLabel[]>;
};

export function useIssueLookups(workspaceId: string): IssueLookups {
  const teams = useTeams(workspaceId);
  const states = useAllWorkflowStates(workspaceId);
  const users = useUsers(workspaceId);
  const labelsByIssue = useLabelsByIssue(workspaceId);
  return useMemo(() => {
    const statesByTeam = new Map<string, SyncedWorkflowState[]>();
    for (const s of states) {
      const list = statesByTeam.get(s.teamId);
      if (list) list.push(s);
      else statesByTeam.set(s.teamId, [s]);
    }
    return {
      teams: new Map(teams.map((t) => [t.id, t])),
      states: new Map(states.map((s) => [s.id, s])),
      statesByTeam,
      users: new Map(users.map((u) => [u.id, u])),
      labelsByIssue,
    };
  }, [teams, states, users, labelsByIssue]);
}
