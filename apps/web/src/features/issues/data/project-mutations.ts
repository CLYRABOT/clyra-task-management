/**
 * Project writes, optimistic like the issue ones in mutations.ts. Planned dates are normalized
 * here the same way the server does, so the local row matches what comes back.
 */
import {
  type CreateProjectInput,
  type MilestoneInput,
  newId,
  type PlannedDate,
  type ProjectHealth,
  periodStart,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedProjectLabel,
  type SyncedProjectUpdate,
  type UpdateMilestoneInput,
  type UpdateProjectInput,
} from "@clyra/domain";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;
const sortedUnique = (ids: readonly string[] | undefined) => [...new Set(ids ?? [])].sort();

function dateFields(key: "startDate" | "targetDate", value: PlannedDate | null | undefined) {
  if (value === undefined) return {};
  return {
    [key]: value ? periodStart(value.date, value.resolution) : null,
    [`${key}Resolution`]: value?.resolution ?? null,
  };
}

function statusTimes(status: SyncedProject["status"], prev: SyncedProject | null, now: string) {
  return {
    startedAt:
      status === "started" || status === "completed"
        ? (prev?.startedAt ?? now)
        : (prev?.startedAt ?? null),
    completedAt: status === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: status === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

export function createProject(workspaceId: string, input: CreateProjectInput): Promise<void> {
  const s = issuesStore.state;
  const now = new Date().toISOString();
  const status = input.status ?? "backlog";
  const project: SyncedProject = {
    id: input.id,
    workspaceId,
    name: input.name.trim(),
    summary: input.summary?.trim() || null,
    icon: input.icon ?? null,
    color: input.color ?? null,
    status,
    priority: input.priority ?? 0,
    leadId: input.leadId ?? null,
    creatorId: s.viewerId[workspaceId] ?? null,
    teamIds: sortedUnique(input.teamIds),
    memberIds: sortedUnique(input.memberIds),
    labelIds: sortedUnique(input.labelIds),
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    ...dateFields("startDate", input.startDate),
    ...dateFields("targetDate", input.targetDate),
    sortOrder:
      s.projects
        .filter((p) => p.workspaceId === workspaceId)
        .reduce((min, p) => Math.min(min, p.sortOrder), 0) - 1,
    // The markdown copy arrives from the server once the document is stored.
    description: null,
    createdAt: now,
    updatedAt: now,
    ...statusTimes(status, null, now),
  };
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "create", model: "project", data: input }], () => {
    engine.collections.project.insert(project);
    (input.milestones ?? []).forEach((m, i) => {
      const row: SyncedMilestone = {
        id: m.id,
        workspaceId,
        projectId: project.id,
        name: m.name.trim(),
        description: m.description?.trim() || null,
        targetDate: null,
        targetDateResolution: null,
        ...dateFields("targetDate", m.targetDate),
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      };
      engine.collections.project_milestone.insert(row);
    });
    for (const blockedById of new Set(input.blockedByIds))
      engine.collections.project_dependency.insert({
        id: newId(),
        workspaceId,
        projectId: project.id,
        blockedById,
        createdAt: now,
      });
  });
}

export function updateProject(
  workspaceId: string,
  projectId: string,
  patch: UpdateProjectInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const prev = issuesStore.state.projects.find((p) => p.id === projectId) ?? null;
  const now = new Date().toISOString();
  const { startDate, targetDate, teamIds, memberIds, labelIds, ...rest } = patch;
  return engine.mutate([{ op: "update", model: "project", id: projectId, data: patch }], () => {
    engine.collections.project.update(projectId, (d: Draft) => {
      Object.assign(d, rest, { updatedAt: now });
      if (teamIds) d.teamIds = sortedUnique(teamIds);
      if (memberIds) d.memberIds = sortedUnique(memberIds);
      if (labelIds) d.labelIds = sortedUnique(labelIds);
      Object.assign(d, dateFields("startDate", startDate), dateFields("targetDate", targetDate));
      if (patch.status && patch.status !== prev?.status)
        Object.assign(d, statusTimes(patch.status, prev, now));
    });
  });
}

export function createProjectLabel(
  workspaceId: string,
  input: { name: string; color: string; description?: string | null },
): SyncedProjectLabel {
  const engine = engineFor(workspaceId);
  const label: SyncedProjectLabel = {
    id: newId(),
    workspaceId,
    name: input.name.trim(),
    color: input.color,
    description: input.description?.trim() || null,
    createdAt: new Date().toISOString(),
  };
  const data = { id: label.id, name: label.name, color: label.color };
  engine
    .mutate([{ op: "create", model: "project_label", data }], () => {
      engine.collections.project_label.insert(label);
    })
    .catch(() => {});
  return label;
}

/** Delete a project. Its issues keep their link on the server; here the project just goes. */
export function deleteProject(workspaceId: string, projectId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "project", id: projectId }], () => {
    engine.collections.project.delete(projectId);
  });
}

export function createMilestone(
  workspaceId: string,
  projectId: string,
  input: MilestoneInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const now = new Date().toISOString();
  const last = issuesStore.state.milestones
    .filter((m) => m.projectId === projectId)
    .reduce((max, m) => Math.max(max, m.sortOrder), -1);
  const row: SyncedMilestone = {
    id: input.id,
    workspaceId,
    projectId,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    targetDate: null,
    targetDateResolution: null,
    ...dateFields("targetDate", input.targetDate),
    sortOrder: last + 1,
    createdAt: now,
    updatedAt: now,
  };
  return engine.mutate(
    [{ op: "create", model: "project_milestone", data: { ...input, projectId } }],
    () => {
      engine.collections.project_milestone.insert(row);
    },
  );
}

export function updateMilestone(
  workspaceId: string,
  milestoneId: string,
  patch: UpdateMilestoneInput,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const { targetDate, ...rest } = patch;
  return engine.mutate(
    [{ op: "update", model: "project_milestone", id: milestoneId, data: patch }],
    () => {
      engine.collections.project_milestone.update(milestoneId, (d: Draft) => {
        Object.assign(d, rest, dateFields("targetDate", targetDate), {
          updatedAt: new Date().toISOString(),
        });
        if (rest.description !== undefined) d.description = rest.description?.trim() || null;
      });
    },
  );
}

/** Delete a milestone; its issues stay in the project without one. */
export function deleteMilestone(workspaceId: string, milestoneId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const detached = issuesStore.state.issues.filter((i) => i.milestoneId === milestoneId);
  return engine.mutate([{ op: "delete", model: "project_milestone", id: milestoneId }], () => {
    for (const i of detached)
      engine.collections.issue.update(i.id, (d: Draft) => {
        d.milestoneId = null;
      });
    engine.collections.project_milestone.delete(milestoneId);
  });
}

/** "`projectId` is blocked by `blockedById`". */
export function createProjectDependency(
  workspaceId: string,
  projectId: string,
  blockedById: string,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const id = newId();
  return engine.mutate(
    [{ op: "create", model: "project_dependency", data: { id, projectId, blockedById } }],
    () => {
      engine.collections.project_dependency.insert({
        id,
        workspaceId,
        projectId,
        blockedById,
        createdAt: new Date().toISOString(),
      });
    },
  );
}

export function deleteProjectDependency(workspaceId: string, id: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "project_dependency", id }], () => {
    engine.collections.project_dependency.delete(id);
  });
}

export function createProjectUpdate(
  workspaceId: string,
  input: { projectId: string; health: ProjectHealth; body: Record<string, unknown> },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId] ?? "";
  const now = new Date().toISOString();
  const id = newId();
  const row: SyncedProjectUpdate = {
    id,
    workspaceId,
    projectId: input.projectId,
    userId: viewerId,
    health: input.health,
    body: input.body,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
  };
  return engine.mutate([{ op: "create", model: "project_update", data: { id, ...input } }], () => {
    engine.collections.project_update.insert(row);
  });
}

export function editProjectUpdate(
  workspaceId: string,
  updateId: string,
  patch: { health?: ProjectHealth; body?: Record<string, unknown> },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const now = new Date().toISOString();
  return engine.mutate(
    [{ op: "update", model: "project_update", id: updateId, data: patch }],
    () => {
      engine.collections.project_update.update(updateId, (d: Draft) => {
        Object.assign(d, patch, { editedAt: now, updatedAt: now });
      });
    },
  );
}

export function deleteProjectUpdate(workspaceId: string, updateId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const reactions = issuesStore.state.projectUpdateReactions.filter((r) => r.updateId === updateId);
  return engine.mutate([{ op: "delete", model: "project_update", id: updateId }], () => {
    for (const r of reactions) engine.collections.project_update_reaction.delete(r.id);
    engine.collections.project_update.delete(updateId);
  });
}

/** Add the viewer's reaction with this emoji, or take it back. */
export async function toggleProjectUpdateReaction(
  workspaceId: string,
  update: Pick<SyncedProjectUpdate, "id" | "projectId">,
  emoji: string,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const viewerId = issuesStore.state.viewerId[workspaceId];
  if (!viewerId) return;
  const mine = issuesStore.state.projectUpdateReactions.find(
    (r) => r.updateId === update.id && r.userId === viewerId && r.emoji === emoji,
  );
  if (mine) {
    await engine.mutate([{ op: "delete", model: "project_update_reaction", id: mine.id }], () => {
      engine.collections.project_update_reaction.delete(mine.id);
    });
    return;
  }
  const id = newId();
  await engine.mutate(
    [{ op: "create", model: "project_update_reaction", data: { id, updateId: update.id, emoji } }],
    () => {
      engine.collections.project_update_reaction.insert({
        id,
        workspaceId,
        projectId: update.projectId,
        updateId: update.id,
        userId: viewerId,
        emoji,
        createdAt: new Date().toISOString(),
      });
    },
  );
}
