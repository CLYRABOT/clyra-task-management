/** Initiative writes, optimistic like the project ones. */
import {
  type CreateInitiativeInput,
  newId,
  type PlannedDate,
  periodStart,
  type SyncedInitiative,
  type UpdateInitiativeInput,
} from "@clyra/domain";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

function targetFields(value: PlannedDate | null | undefined) {
  if (value === undefined) return {};
  return {
    targetDate: value ? periodStart(value.date, value.resolution) : null,
    targetDateResolution: value?.resolution ?? null,
  };
}

function statusTimes(
  status: SyncedInitiative["status"],
  prev: SyncedInitiative | null,
  now: string,
) {
  const started = status === "active" || status === "completed";
  return {
    startedAt: started ? (prev?.startedAt ?? now) : (prev?.startedAt ?? null),
    completedAt: status === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: status === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

export function createInitiative(workspaceId: string, input: CreateInitiativeInput): Promise<void> {
  const s = issuesStore.state;
  const now = new Date().toISOString();
  const status = input.status ?? "planned";
  const mine = s.initiatives.filter((i) => i.workspaceId === workspaceId);
  const initiative: SyncedInitiative = {
    id: input.id,
    workspaceId,
    // Provisional until the server's number arrives.
    number: mine.reduce((max, i) => Math.max(max, i.number), 0) + 1,
    name: input.name.trim(),
    summary: input.summary?.trim() || null,
    description: null,
    icon: input.icon ?? null,
    color: input.color ?? null,
    status,
    priority: input.priority ?? 0,
    ownerId: input.ownerId ?? null,
    creatorId: s.viewerId[workspaceId] ?? null,
    targetDate: null,
    targetDateResolution: null,
    ...targetFields(input.targetDate),
    sortOrder: mine.reduce((min, i) => Math.min(min, i.sortOrder), 0) - 1,
    createdAt: now,
    updatedAt: now,
    ...statusTimes(status, null, now),
  };
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "create", model: "initiative", data: input }], () => {
    engine.collections.initiative.insert(initiative);
    for (const parentId of new Set(input.parentIds))
      engine.collections.initiative_parent.insert({
        id: newId(),
        workspaceId,
        initiativeId: initiative.id,
        parentId,
      });
    for (const projectId of new Set(input.projectIds))
      engine.collections.initiative_project.insert({
        id: newId(),
        workspaceId,
        initiativeId: initiative.id,
        projectId,
      });
  });
}

export function updateInitiative(
  workspaceId: string,
  id: string,
  patch: UpdateInitiativeInput,
): Promise<void> {
  const prev = issuesStore.state.initiatives.find((i) => i.id === id) ?? null;
  const now = new Date().toISOString();
  const { targetDate, ...rest } = patch;
  const local: Record<string, unknown> = {
    ...rest,
    ...targetFields(targetDate),
    ...(patch.status && prev && patch.status !== prev.status
      ? statusTimes(patch.status, prev, now)
      : {}),
    updatedAt: now,
  };
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "initiative", id, data: patch }], () => {
    engine.collections.initiative.update(id, (draft: Record<string, unknown>) => {
      Object.assign(draft, local);
    });
  });
}

/** Deletes it; its links go too (sub-initiatives stay, projects are untouched). */
export function deleteInitiative(workspaceId: string, id: string): Promise<void> {
  const s = issuesStore.state;
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "initiative", id }], () => {
    for (const p of s.initiativeParents)
      if (p.initiativeId === id || p.parentId === id)
        engine.collections.initiative_parent.delete(p.id);
    for (const p of s.initiativeProjects)
      if (p.initiativeId === id) engine.collections.initiative_project.delete(p.id);
    engine.collections.initiative.delete(id);
  });
}

export function addInitiativeParent(
  workspaceId: string,
  initiativeId: string,
  parentId: string,
): Promise<void> {
  const row = { id: newId(), workspaceId, initiativeId, parentId };
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "create", model: "initiative_parent", data: row }], () => {
    engine.collections.initiative_parent.insert(row);
  });
}

export function removeInitiativeParent(workspaceId: string, linkId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "initiative_parent", id: linkId }], () => {
    engine.collections.initiative_parent.delete(linkId);
  });
}

export function addInitiativeProject(
  workspaceId: string,
  initiativeId: string,
  projectId: string,
): Promise<void> {
  const row = { id: newId(), workspaceId, initiativeId, projectId };
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "create", model: "initiative_project", data: row }], () => {
    engine.collections.initiative_project.insert(row);
  });
}

export function removeInitiativeProject(workspaceId: string, linkId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "initiative_project", id: linkId }], () => {
    engine.collections.initiative_project.delete(linkId);
  });
}
