/** Read hooks for projects, over the same local store as hooks.ts. */
import type {
  ProjectHistoryEntry,
  SyncedIssue,
  SyncedMilestone,
  SyncedProject,
  SyncedProjectDependency,
  SyncedProjectLabel,
  SyncedProjectUpdate,
  WorkflowStateType,
} from "@clyra/domain";
import { sameFields, sameMap, useRows } from "@clyra/sync-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { groupReactions, type ReactionGroup } from "./hooks.ts";
import { issuesStore } from "./store.ts";
import { engineFor, useSource } from "./sync.ts";

/** The workspace's projects, in manual order (newest first by default). */
export function useProjects(workspaceId: string): SyncedProject[] {
  const projects = useSelector(issuesStore, (s) => s.projects);
  return useMemo(
    () =>
      projects
        .filter((p) => p.workspaceId === workspaceId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [projects, workspaceId],
  );
}

export function useProject(projectId: string | null | undefined): SyncedProject | undefined {
  const projects = useSelector(issuesStore, (s) => s.projects);
  return useMemo(() => projects.find((p) => p.id === projectId), [projects, projectId]);
}

export function useMilestones(projectId: string | null | undefined): SyncedMilestone[] {
  const milestones = useSelector(issuesStore, (s) => s.milestones);
  return useMemo(
    () =>
      milestones
        .filter((m) => m.projectId === projectId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [milestones, projectId],
  );
}

export function useProjectLabels(workspaceId: string): SyncedProjectLabel[] {
  const labels = useSelector(issuesStore, (s) => s.projectLabels);
  return useMemo(
    () =>
      labels
        .filter((l) => l.workspaceId === workspaceId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [labels, workspaceId],
  );
}

/** projectId → issue counts, for progress in lists. */
export function useProjectProgress(
  workspaceId: string,
): Map<string, { total: number; done: number }> {
  const source = useSource<SyncedIssue>("issue", workspaceId);
  const states = useSelector(issuesStore, (s) => s.states);
  const typeOf = useMemo(() => new Map(states.map((s) => [s.id, s.type])), [states]);
  return useRows(
    source,
    (issues) => {
      const map = new Map<string, { total: number; done: number }>();
      for (const i of issues) {
        if (!i.projectId) continue;
        const type = typeOf.get(i.stateId);
        // Canceled work doesn't count toward the total, as in Linear.
        if (type === "canceled") continue;
        const p = map.get(i.projectId) ?? { total: 0, done: 0 };
        p.total++;
        if (type === "completed") p.done++;
        map.set(i.projectId, p);
      }
      return map;
    },
    [typeOf],
    (a, b) => sameMap(a, b, sameFields),
  );
}

/** A project's updates, newest first. The first one is the project's current health. */
export function useProjectUpdates(projectId: string | null | undefined): SyncedProjectUpdate[] {
  const updates = useSelector(issuesStore, (s) => s.projectUpdates);
  return useMemo(
    () =>
      updates
        .filter((u) => u.projectId === projectId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [updates, projectId],
  );
}

/** projectId → its latest update, for health in lists. */
export function useLatestProjectUpdates(workspaceId: string): Map<string, SyncedProjectUpdate> {
  const updates = useSelector(issuesStore, (s) => s.projectUpdates);
  return useMemo(() => {
    const map = new Map<string, SyncedProjectUpdate>();
    for (const u of updates) {
      if (u.workspaceId !== workspaceId) continue;
      const cur = map.get(u.projectId);
      if (!cur || u.createdAt > cur.createdAt) map.set(u.projectId, u);
    }
    return map;
  }, [updates, workspaceId]);
}

export function useProjectUpdateReactions(updateId: string, viewerId: string): ReactionGroup[] {
  const reactions = useSelector(issuesStore, (s) => s.projectUpdateReactions);
  return useMemo(
    () =>
      groupReactions(
        reactions.filter((r) => r.updateId === updateId),
        viewerId,
      ),
    [reactions, updateId, viewerId],
  );
}

/** What blocks this project and what it blocks. */
export function useProjectDependencies(projectId: string): {
  blockedBy: SyncedProjectDependency[];
  blocking: SyncedProjectDependency[];
} {
  const deps = useSelector(issuesStore, (s) => s.projectDependencies);
  return useMemo(
    () => ({
      blockedBy: deps.filter((d) => d.projectId === projectId),
      blocking: deps.filter((d) => d.blockedById === projectId),
    }),
    [deps, projectId],
  );
}

export function useProjectIssues(projectId: string): SyncedIssue[] {
  return useRows(
    useSource<SyncedIssue>("issue"),
    (issues) => issues.filter((i) => i.projectId === projectId),
    [projectId],
  );
}

export type ProgressCounts = {
  /** Issues in scope: everything but canceled ones. */
  scope: number;
  started: number;
  completed: number;
};

/** Scope, started and completed counts for a set of issues (canceled ones are out of scope). */
export function useIssueProgress(issues: SyncedIssue[]): ProgressCounts & {
  byMilestone: Map<string, ProgressCounts>;
} {
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(() => {
    const typeOf = new Map<string, WorkflowStateType>(states.map((s) => [s.id, s.type]));
    const total: ProgressCounts = { scope: 0, started: 0, completed: 0 };
    const byMilestone = new Map<string, ProgressCounts>();
    for (const i of issues) {
      const type = typeOf.get(i.stateId);
      if (type === "canceled") continue;
      const buckets = [total];
      if (i.milestoneId) {
        const m = byMilestone.get(i.milestoneId) ?? { scope: 0, started: 0, completed: 0 };
        byMilestone.set(i.milestoneId, m);
        buckets.push(m);
      }
      for (const b of buckets) {
        b.scope++;
        if (type === "started") b.started++;
        if (type === "completed") b.completed++;
      }
    }
    return { ...total, byMilestone };
  }, [issues, states]);
}

/**
 * A project's activity (lazy model). Refetched when the project, its milestones or its updates
 * change, so a teammate's edit shows up as it lands.
 */
export function useProjectHistory(project: SyncedProject, version: string) {
  return useQuery({
    queryKey: ["project-history", project.workspaceId, project.id, project.updatedAt, version],
    queryFn: async () => {
      const lines = await engineFor(project.workspaceId).batch(
        `model=project_history&projectId=${project.id}`,
      );
      return lines.flatMap((l) =>
        "m" in l && l.m === "project_history" ? [l.d as ProjectHistoryEntry] : [],
      );
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

/** Every milestone of the workspace's projects, in project order then their own order. */
export function useWorkspaceMilestones(workspaceId: string): SyncedMilestone[] {
  const milestones = useSelector(issuesStore, (s) => s.milestones);
  return useMemo(
    () =>
      milestones
        .filter((m) => m.workspaceId === workspaceId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [milestones, workspaceId],
  );
}

export type ProjectIssueStats = {
  /** Issues that count (canceled ones don't, as in Linear). */
  total: number;
  done: number;
  open: number;
  /** Completed since the first of this month. */
  doneThisMonth: number;
  /** Open issues past their due date. */
  overdue: number;
};

/** Issue counts per project, for list views that show many projects at once. */
export function useProjectIssueStats(workspaceId: string): Map<string, ProjectIssueStats> {
  const source = useSource<SyncedIssue>("issue", workspaceId);
  const states = useSelector(issuesStore, (s) => s.states);
  const typeOf = useMemo(() => new Map(states.map((s) => [s.id, s.type])), [states]);
  return useRows(
    source,
    (issues) => {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const today = now.toISOString().slice(0, 10);
      const map = new Map<string, ProjectIssueStats>();
      for (const i of issues) {
        if (!i.projectId) continue;
        const type = typeOf.get(i.stateId);
        if (type === "canceled") continue;
        let p = map.get(i.projectId);
        if (!p) {
          p = { total: 0, done: 0, open: 0, doneThisMonth: 0, overdue: 0 };
          map.set(i.projectId, p);
        }
        p.total++;
        if (type === "completed") {
          p.done++;
          if (i.completedAt && i.completedAt >= monthStart) p.doneThisMonth++;
        } else {
          p.open++;
          if (i.dueDate && i.dueDate < today) p.overdue++;
        }
      }
      return map;
    },
    [typeOf],
    (a, b) => sameMap(a, b, sameFields),
  );
}

/** Open (not completed or canceled) issues that belong to a project: the workload view's input. */
export function useOpenProjectIssues(workspaceId: string): SyncedIssue[] {
  const source = useSource<SyncedIssue>("issue", workspaceId);
  const states = useSelector(issuesStore, (s) => s.states);
  const closed = useMemo(
    () =>
      new Set(
        states.filter((s) => s.type === "completed" || s.type === "canceled").map((s) => s.id),
      ),
    [states],
  );
  return useRows(
    source,
    (issues) => issues.filter((i) => i.projectId !== null && !closed.has(i.stateId)),
    [closed],
  );
}
