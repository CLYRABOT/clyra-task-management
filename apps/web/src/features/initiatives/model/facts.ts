/**
 * Everything the list filters, groups, sorts and shows about one initiative, worked out once
 * from synced rows. Projects roll up through sub-initiatives, and so do the contributing teams.
 */
import {
  type InitiativeGraph,
  initiativeProjectIds,
  type ProjectHealth,
  type SyncedInitiative,
} from "@clyra/domain";

export type InitiativeFacts = {
  initiative: SyncedInitiative;
  /** Projects of the initiative and of every sub-initiative, each once. */
  projectIds: string[];
  /** Of those, the ones in progress. */
  activeProjectIds: string[];
  /** Teams of those projects, sorted. */
  teamIds: string[];
  /** Health from the latest update; null when there is none. */
  health: ProjectHealth | null;
  healthUpdatedAt: string | null;
  /** Share of the projects' issues that are done (0 with no issues). */
  progress: number;
};

export type FactsInput = {
  initiatives: readonly SyncedInitiative[];
  graph: InitiativeGraph;
  projectLinks: readonly { initiativeId: string; projectId: string }[];
  projects: readonly { id: string; status: string; teamIds: readonly string[] }[];
  latestUpdates: ReadonlyMap<string, { health: ProjectHealth; createdAt: string }>;
  progress: ReadonlyMap<string, { total: number; done: number }>;
};

export function buildInitiativeFacts(input: FactsInput): InitiativeFacts[] {
  const projectById = new Map(input.projects.map((p) => [p.id, p]));
  return input.initiatives.map((initiative) => {
    // A link to a project the viewer can't see (another team's) still counts as unknown: skip it.
    const projectIds = [
      ...initiativeProjectIds(input.graph, input.projectLinks, initiative.id),
    ].filter((id) => projectById.has(id));
    const teams = new Set<string>();
    let total = 0;
    let done = 0;
    for (const id of projectIds) {
      for (const t of projectById.get(id)?.teamIds ?? []) teams.add(t);
      const p = input.progress.get(id);
      if (p) {
        total += p.total;
        done += p.done;
      }
    }
    const latest = input.latestUpdates.get(initiative.id);
    return {
      initiative,
      projectIds,
      activeProjectIds: projectIds.filter((id) => projectById.get(id)?.status === "started"),
      teamIds: [...teams].sort(),
      health: latest?.health ?? null,
      healthUpdatedAt: latest?.createdAt ?? null,
      progress: total ? done / total : 0,
    };
  });
}
