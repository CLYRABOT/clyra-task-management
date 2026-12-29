/** Cycles: reads over the local store and the two writes clients make (settings, name). */
import {
  type CycleSettingsInput,
  type CycleUpdateInput,
  cyclePhase,
  cyclesTeamId,
  type SyncedCycle,
  type SyncedIssue,
  type SyncedTeam,
  todayIn,
} from "@clyra/domain";
import { useRows } from "@clyra/sync-react";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor, useSource } from "./sync.ts";

type Draft = Record<string, unknown>;

export type TeamCycles = {
  today: string;
  current: SyncedCycle | null;
  upcoming: SyncedCycle[];
  /** Newest first. */
  past: SyncedCycle[];
};

/** A team's cycles split by where they stand today, in the team's time zone. */
export function useTeamCycles(team: SyncedTeam | undefined): TeamCycles {
  const cycles = useSelector(issuesStore, (s) => s.cycles);
  const teams = useSelector(issuesStore, (s) => s.teams);
  // A sub-team follows its parent's schedule when the parent runs cycles (T22).
  const owner = team ? teams.find((t) => t.id === cyclesTeamId(teams, team.id)) : undefined;
  return useMemo(() => {
    const today = todayIn(owner?.timeZone ?? team?.timeZone ?? "UTC");
    const mine = cycles
      .filter((c) => c.teamId === (owner?.id ?? team?.id))
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    return {
      today,
      current: mine.find((c) => cyclePhase(c, today) === "current") ?? null,
      upcoming: mine.filter((c) => cyclePhase(c, today) === "upcoming"),
      past: mine.filter((c) => cyclePhase(c, today) === "past").reverse(),
    };
  }, [cycles, team?.id, team?.timeZone, owner?.id, owner?.timeZone]);
}

export function useCycle(cycleId: string | null | undefined): SyncedCycle | undefined {
  return useSelector(issuesStore, (s) =>
    cycleId ? s.cycles.find((c) => c.id === cycleId) : undefined,
  );
}

export function useCycleIssues(cycleId: string | undefined): SyncedIssue[] {
  return useRows(
    useSource<SyncedIssue>("issue"),
    (issues) => (cycleId ? issues.filter((i) => i.cycleId === cycleId) : []),
    [cycleId],
  );
}

const SETTING_FIELDS = {
  enabled: "cyclesEnabled",
  durationWeeks: "cycleDurationWeeks",
  startDay: "cycleStartDay",
  cooldownWeeks: "cycleCooldownWeeks",
  upcomingCount: "cycleUpcomingCount",
  autoAddStarted: "cycleAutoAddStarted",
  autoAddCompleted: "cycleAutoAddCompleted",
  removeToBacklog: "cycleRemoveToBacklog",
  timeZone: "timeZone",
} as const satisfies Record<keyof CycleSettingsInput, keyof SyncedTeam>;

/**
 * The team's settings change at once; the cycles themselves (created, re-dated, completed) arrive
 * from the server in the same transaction's delta, since the schedule is the server's to lay out.
 */
export function updateCycleSettings(
  workspaceId: string,
  teamId: string,
  patch: CycleSettingsInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "cycleSettings", model: "team", id: teamId, data: patch }], () => {
    engine.collections.team.update(teamId, (draft: Draft) => {
      for (const [k, v] of Object.entries(patch))
        draft[SETTING_FIELDS[k as keyof CycleSettingsInput]] = v;
    });
  });
}

export function updateCycle(
  workspaceId: string,
  cycleId: string,
  patch: CycleUpdateInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const data = Object.fromEntries(
    Object.entries(patch).map(([k, v]) => [k, typeof v === "string" ? v.trim() || null : v]),
  );
  return engine.mutate([{ op: "update", model: "cycle", id: cycleId, data }], () => {
    engine.collections.cycle.update(cycleId, (draft: Draft) => {
      Object.assign(draft, data, { updatedAt: new Date().toISOString() });
    });
  });
}

export type TeamPermissions = {
  /** Identity, access settings and member roles (team owners and workspace admins). */
  manage: boolean;
  /** Add and remove members. */
  members: boolean;
  /** Workflow, team labels, cycles and sub-issue rules. */
  settings: boolean;
  /** The viewer's own role in the team, if they're on it. */
  role: "owner" | "member" | null;
};

/** Mirrors the server's team.manage / team.members / workflow.manage checks (Batch 3 T1, T2). */
export function useTeamPermissions(team: SyncedTeam | undefined, role: string): TeamPermissions {
  const mine = useSelector(issuesStore, (s) =>
    team
      ? s.teamMembers.find(
          (m) => m.teamId === team.id && m.principalId === s.viewerId[team.workspaceId],
        )
      : undefined,
  );
  return useMemo(() => {
    const myRole = mine?.role ?? null;
    if (!team) return { manage: false, members: false, settings: false, role: myRole };
    // A retired team (T11) is read-only; `manage` stays so its owners can restore or delete it.
    if (role === "owner" || role === "admin")
      return { manage: true, members: true, settings: !team.retiredAt, role: myRole };
    if (role === "guest" || !myRole)
      return { manage: false, members: false, settings: false, role: myRole };
    const owner = myRole === "owner";
    return {
      manage: owner,
      members: owner || team.memberManage === "members",
      settings: !team.retiredAt && (owner || team.settingsManage === "members"),
      role: myRole,
    };
  }, [team, role, mine]);
}

/** Whether the viewer may change the team's workflow settings (cycles, statuses, labels). */
export function useCanManageTeam(team: SyncedTeam | undefined, role: string): boolean {
  return useTeamPermissions(team, role).settings;
}

/** Teams whose workflow and labels the viewer may change (workflow.manage), by id. */
export function useConfigurableTeamIds(workspaceId: string, role: string): ReadonlySet<string> {
  const teams = useSelector(issuesStore, (s) => s.teams);
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  const me = useSelector(issuesStore, (s) => s.viewerId[workspaceId]);
  return useMemo(() => {
    const ids = new Set<string>();
    const admin = role === "owner" || role === "admin";
    for (const t of teams) {
      if (t.workspaceId !== workspaceId) continue;
      const mine = members.find((m) => m.teamId === t.id && m.principalId === me);
      if (
        admin ||
        (role !== "guest" && mine && (mine.role === "owner" || t.settingsManage === "members"))
      )
        ids.add(t.id);
    }
    return ids;
  }, [teams, members, me, workspaceId, role]);
}
