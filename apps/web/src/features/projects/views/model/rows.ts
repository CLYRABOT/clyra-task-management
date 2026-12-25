/**
 * One row per project with everything the views show, built once per render of the page so
 * the table, board, gallery, portfolio and timeline all read the same facts.
 */
import {
  type ProjectHealth,
  periodEnd,
  periodStart,
  type SyncedInitiative,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedProjectLabel,
  type SyncedTeam,
  type SyncedUser,
} from "@clyra/domain";
import { useMemo } from "react";
import {
  type ProjectIssueStats,
  useInitiativeLinks,
  useInitiatives,
  useLatestProjectUpdates,
  useProjectIssueStats,
  useProjectLabels,
  useProjects,
  useTeams,
  useUsers,
  useWorkspaceMilestones,
} from "#/features/issues/index.ts";

export type ProjectRow = {
  project: SyncedProject;
  lead: SyncedUser | undefined;
  members: SyncedUser[];
  teams: SyncedTeam[];
  labels: SyncedProjectLabel[];
  initiatives: SyncedInitiative[];
  milestones: SyncedMilestone[];
  /** The first milestone that isn't past its target date, else the last one. */
  nextMilestone: SyncedMilestone | undefined;
  /** From the latest update; null before the first one. */
  health: ProjectHealth | null;
  lastUpdateAt: string | null;
  stats: ProjectIssueStats;
  /** done / total, 0 without issues. */
  progress: number;
  /** First and last day the project spans (periods expanded), when both dates are set. */
  span: { start: string; end: string } | null;
  /** Share of the span already gone, 0–1; null without both dates. */
  elapsed: number | null;
  /** Target date as the last day of its period. */
  targetEnd: string | null;
  /** Open work past its target date. */
  overdue: boolean;
  /** Open, with the target within the next 30 days. */
  endingSoon: boolean;
  /** Open, and no update for 14 days (or none since it started). */
  stale: boolean;
  /** At risk, off track or overdue. */
  needsAttention: boolean;
  /** Not completed or canceled. */
  open: boolean;
};

const EMPTY_STATS: ProjectIssueStats = { total: 0, done: 0, open: 0, doneThisMonth: 0, overdue: 0 };
const DAY = 86_400_000;

export const todayIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export function useProjectRows(workspaceId: string, teamId?: string): ProjectRow[] {
  const projects = useProjects(workspaceId);
  const users = useUsers(workspaceId);
  const teams = useTeams(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const initiatives = useInitiatives(workspaceId);
  const links = useInitiativeLinks(workspaceId);
  const latest = useLatestProjectUpdates(workspaceId);
  const stats = useProjectIssueStats(workspaceId);
  const milestones = useWorkspaceMilestones(workspaceId);

  return useMemo(() => {
    const userById = new Map(users.map((u) => [u.id, u]));
    const teamById = new Map(teams.map((t) => [t.id, t]));
    const labelById = new Map(labels.map((l) => [l.id, l]));
    const initiativeById = new Map(initiatives.map((i) => [i.id, i]));
    const initiativesOf = new Map<string, SyncedInitiative[]>();
    for (const l of links.projects) {
      const i = initiativeById.get(l.initiativeId);
      if (i) initiativesOf.set(l.projectId, [...(initiativesOf.get(l.projectId) ?? []), i]);
    }
    const milestonesOf = new Map<string, SyncedMilestone[]>();
    for (const m of milestones)
      milestonesOf.set(m.projectId, [...(milestonesOf.get(m.projectId) ?? []), m]);
    const today = todayIso();
    const staleBefore = new Date(Date.now() - 14 * DAY).toISOString();

    return projects
      .filter((p) => !teamId || p.teamIds.includes(teamId))
      .map((project): ProjectRow => {
        const s = stats.get(project.id) ?? EMPTY_STATS;
        const update = latest.get(project.id);
        const open = project.status !== "completed" && project.status !== "canceled";
        const start =
          project.startDate && project.startDateResolution
            ? periodStart(project.startDate, project.startDateResolution)
            : null;
        const targetEnd =
          project.targetDate && project.targetDateResolution
            ? periodEnd(project.targetDate, project.targetDateResolution)
            : null;
        const span = start && targetEnd && start <= targetEnd ? { start, end: targetEnd } : null;
        const total = span ? Math.max(1, daysBetween(span.start, span.end)) : 0;
        const elapsed = span
          ? Math.min(1, Math.max(0, daysBetween(span.start, today) / total))
          : null;
        const overdue = open && targetEnd !== null && targetEnd < today;
        const endingSoon =
          open && targetEnd !== null && !overdue && daysBetween(today, targetEnd) <= 30;
        const health = update?.health ?? null;
        const ms = milestonesOf.get(project.id) ?? [];
        return {
          project,
          lead: project.leadId ? userById.get(project.leadId) : undefined,
          members: project.memberIds.flatMap((id) => userById.get(id) ?? []),
          teams: project.teamIds.flatMap((id) => teamById.get(id) ?? []),
          labels: project.labelIds.flatMap((id) => labelById.get(id) ?? []),
          initiatives: initiativesOf.get(project.id) ?? [],
          milestones: ms,
          nextMilestone: ms.find((m) => !m.targetDate || m.targetDate >= today) ?? ms.at(-1),
          health,
          lastUpdateAt: update?.createdAt ?? null,
          stats: s,
          progress: s.total ? s.done / s.total : 0,
          span,
          elapsed,
          targetEnd,
          overdue,
          endingSoon,
          stale:
            project.status === "started" &&
            (update ? update.createdAt < staleBefore : (project.startedAt ?? "") < staleBefore),
          needsAttention: open && (health === "at_risk" || health === "off_track" || overdue),
          open,
        };
      });
  }, [projects, users, teams, labels, initiatives, links, latest, stats, milestones, teamId]);
}
