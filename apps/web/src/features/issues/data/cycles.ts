/** Cycles: reads over the local store and the two writes clients make (settings, name). */
import {
  type CycleSettingsInput,
  type CycleUpdateInput,
  cyclePhase,
  type SyncedCycle,
  type SyncedIssue,
  type SyncedTeam,
  todayIn,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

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
  return useMemo(() => {
    const today = todayIn(team?.timeZone ?? "UTC");
    const mine = cycles
      .filter((c) => c.teamId === team?.id)
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    return {
      today,
      current: mine.find((c) => cyclePhase(c, today) === "current") ?? null,
      upcoming: mine.filter((c) => cyclePhase(c, today) === "upcoming"),
      past: mine.filter((c) => cyclePhase(c, today) === "past").reverse(),
    };
  }, [cycles, team?.id, team?.timeZone]);
}

export function useCycle(cycleId: string | null | undefined): SyncedCycle | undefined {
  return useSelector(issuesStore, (s) =>
    cycleId ? s.cycles.find((c) => c.id === cycleId) : undefined,
  );
}

export function useCycleIssues(cycleId: string | undefined): SyncedIssue[] {
  const issues = useSelector(issuesStore, (s) => s.issues);
  return useMemo(
    () => (cycleId ? issues.filter((i) => i.cycleId === cycleId) : []),
    [issues, cycleId],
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

/** Mirrors the server's team.manage: admins, or members of the team who aren't guests. */
export function useCanManageTeam(team: SyncedTeam | undefined, role: string): boolean {
  return useSelector(issuesStore, (s) => {
    if (!team) return false;
    if (role === "owner" || role === "admin") return true;
    const me = s.viewerId[team.workspaceId];
    return (
      role !== "guest" && s.teamMembers.some((m) => m.teamId === team.id && m.principalId === me)
    );
  });
}
