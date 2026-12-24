/** Initiative writes, optimistic like the project ones. */
import {
  type CreateInitiativeInput,
  newId,
  type PlannedDate,
  type ProjectHealth,
  periodStart,
  type SyncedInitiative,
  type SyncedInitiativeUpdate,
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
    labelIds: [...new Set(input.labelIds ?? [])].sort(),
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
  const { targetDate, labelIds, ...rest } = patch;
  const local: Record<string, unknown> = {
    ...rest,
    ...(labelIds ? { labelIds: [...new Set(labelIds)].sort() } : {}),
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
    for (const r of s.initiativeUpdateReactions)
      if (r.initiativeId === id) engine.collections.initiative_update_reaction.delete(r.id);
    for (const u of s.initiativeUpdates)
      if (u.initiativeId === id) engine.collections.initiative_update.delete(u.id);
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

/* ---- Initiative updates ---- */

type Draft = Record<string, unknown>;

export function createInitiativeUpdate(
  workspaceId: string,
  input: { initiativeId: string; health: ProjectHealth; body: Record<string, unknown> },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId] ?? "";
  const now = new Date().toISOString();
  const id = newId();
  const row: SyncedInitiativeUpdate = {
    id,
    workspaceId,
    initiativeId: input.initiativeId,
    userId: viewerId,
    health: input.health,
    body: input.body,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
  };
  return engine.mutate(
    [{ op: "create", model: "initiative_update", data: { id, ...input } }],
    () => {
      engine.collections.initiative_update.insert(row);
    },
  );
}

export function editInitiativeUpdate(
  workspaceId: string,
  updateId: string,
  patch: { health?: ProjectHealth; body?: Record<string, unknown> },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const now = new Date().toISOString();
  return engine.mutate(
    [{ op: "update", model: "initiative_update", id: updateId, data: patch }],
    () => {
      engine.collections.initiative_update.update(updateId, (d: Draft) => {
        Object.assign(d, patch, { editedAt: now, updatedAt: now });
      });
    },
  );
}

export function deleteInitiativeUpdate(workspaceId: string, updateId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const reactions = issuesStore.state.initiativeUpdateReactions.filter(
    (r) => r.updateId === updateId,
  );
  return engine.mutate([{ op: "delete", model: "initiative_update", id: updateId }], () => {
    for (const r of reactions) engine.collections.initiative_update_reaction.delete(r.id);
    engine.collections.initiative_update.delete(updateId);
  });
}

/** Add the viewer's reaction with this emoji, or take it back. */
export async function toggleInitiativeUpdateReaction(
  workspaceId: string,
  update: Pick<SyncedInitiativeUpdate, "id" | "initiativeId">,
  emoji: string,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId];
  if (!viewerId) return;
  const mine = issuesStore.state.initiativeUpdateReactions.find(
    (r) => r.updateId === update.id && r.userId === viewerId && r.emoji === emoji,
  );
  if (mine) {
    await engine.mutate(
      [{ op: "delete", model: "initiative_update_reaction", id: mine.id }],
      () => {
        engine.collections.initiative_update_reaction.delete(mine.id);
      },
    );
    return;
  }
  const id = newId();
  await engine.mutate(
    [
      {
        op: "create",
        model: "initiative_update_reaction",
        data: { id, updateId: update.id, emoji },
      },
    ],
    () => {
      engine.collections.initiative_update_reaction.insert({
        id,
        workspaceId,
        initiativeId: update.initiativeId,
        updateId: update.id,
        userId: viewerId,
        emoji,
        createdAt: new Date().toISOString(),
      });
    },
  );
}
