/** Read hooks for initiatives, over the same local store as hooks.ts. */
import {
  type InitiativeGraph,
  initiativeGraph,
  initiativeProjectIds,
  type SyncedInitiative,
  type SyncedInitiativeParent,
  type SyncedInitiativeProject,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";

/** The workspace's initiatives in manual order (newest first by default). */
export function useInitiatives(workspaceId: string): SyncedInitiative[] {
  const initiatives = useSelector(issuesStore, (s) => s.initiatives);
  return useMemo(
    () =>
      initiatives
        .filter((i) => i.workspaceId === workspaceId)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [initiatives, workspaceId],
  );
}

export function useInitiative(id: string | null | undefined): SyncedInitiative | undefined {
  const initiatives = useSelector(issuesStore, (s) => s.initiatives);
  return useMemo(() => initiatives.find((i) => i.id === id), [initiatives, id]);
}

export type InitiativeLinks = {
  graph: InitiativeGraph;
  parents: SyncedInitiativeParent[];
  projects: SyncedInitiativeProject[];
};

/**
 * The workspace's nesting graph and project links. Links to initiatives not held here (deleted
 * a moment ago) are left out, so they never show as dangling rows.
 */
export function useInitiativeLinks(workspaceId: string): InitiativeLinks {
  const initiatives = useSelector(issuesStore, (s) => s.initiatives);
  const parents = useSelector(issuesStore, (s) => s.initiativeParents);
  const projects = useSelector(issuesStore, (s) => s.initiativeProjects);
  return useMemo(() => {
    const held = new Set(initiatives.filter((i) => i.workspaceId === workspaceId).map((i) => i.id));
    const live = parents.filter(
      (p) => p.workspaceId === workspaceId && held.has(p.initiativeId) && held.has(p.parentId),
    );
    return {
      graph: initiativeGraph(live),
      parents: live,
      projects: projects.filter((p) => p.workspaceId === workspaceId && held.has(p.initiativeId)),
    };
  }, [initiatives, parents, projects, workspaceId]);
}

/** Project ids an initiative covers: its own and (unless `directOnly`) its sub-initiatives'. */
export function useInitiativeProjectIds(
  links: InitiativeLinks,
  initiativeId: string,
  directOnly = false,
): Set<string> {
  return useMemo(
    () => initiativeProjectIds(links.graph, links.projects, initiativeId, directOnly),
    [links, initiativeId, directOnly],
  );
}
