import type {
  SyncedCycle,
  SyncedLabel,
  SyncedMilestone,
  SyncedProject,
  SyncedTeam,
  SyncedUser,
  SyncedWorkflowState,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { useAllWorkflowStates, useLabelsByIssue, useTeams, useUsers } from "../data/hooks.ts";
import { useProjects } from "../data/project-hooks.ts";
import { issuesStore } from "../data/store.ts";

/** Id → row maps a list/board needs to render many issues without a hook per cell. */
export type IssueLookups = {
  teams: Map<string, SyncedTeam>;
  states: Map<string, SyncedWorkflowState>;
  statesByTeam: Map<string, SyncedWorkflowState[]>;
  users: Map<string, SyncedUser>;
  labelsByIssue: Map<string, SyncedLabel[]>;
  projects: Map<string, SyncedProject>;
  cycles: Map<string, SyncedCycle>;
  milestones: Map<string, SyncedMilestone>;
};

export function useIssueLookups(workspaceId: string): IssueLookups {
  const teams = useTeams(workspaceId);
  const states = useAllWorkflowStates(workspaceId);
  const users = useUsers(workspaceId);
  const labelsByIssue = useLabelsByIssue(workspaceId);
  const projects = useProjects(workspaceId);
  const cycles = useSelector(issuesStore, (s) => s.cycles);
  const milestones = useSelector(issuesStore, (s) => s.milestones);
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
      projects: new Map(projects.map((p) => [p.id, p])),
      cycles: new Map(cycles.filter((c) => c.workspaceId === workspaceId).map((c) => [c.id, c])),
      milestones: new Map(milestones.map((m) => [m.id, m])),
    };
  }, [teams, states, users, labelsByIssue, projects, cycles, milestones, workspaceId]);
}
