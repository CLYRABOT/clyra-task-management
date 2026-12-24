/** Read hooks for projects, over the same local store as hooks.ts. */
import type { SyncedMilestone, SyncedProject, SyncedProjectLabel } from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";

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
  const issues = useSelector(issuesStore, (s) => s.issues);
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(() => {
    const typeOf = new Map(states.map((s) => [s.id, s.type]));
    const map = new Map<string, { total: number; done: number }>();
    for (const i of issues) {
      if (i.workspaceId !== workspaceId || !i.projectId) continue;
      const type = typeOf.get(i.stateId);
      // Canceled work doesn't count toward the total, as in Linear.
      if (type === "canceled") continue;
      const p = map.get(i.projectId) ?? { total: 0, done: 0 };
      p.total++;
      if (type === "completed") p.done++;
      map.set(i.projectId, p);
    }
    return map;
  }, [issues, states, workspaceId]);
}
