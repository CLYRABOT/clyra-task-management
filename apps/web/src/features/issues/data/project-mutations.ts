/**
 * Project writes, optimistic like the issue ones in mutations.ts. Planned dates are normalized
 * here the same way the server does, so the local row matches what comes back.
 */
import {
  type CreateProjectInput,
  newId,
  type PlannedDate,
  periodStart,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedProjectLabel,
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
  input: { name: string; color: string },
): SyncedProjectLabel {
  const engine = engineFor(workspaceId);
  const label = { id: newId(), workspaceId, name: input.name.trim(), color: input.color };
  const data = { id: label.id, name: label.name, color: label.color };
  engine
    .mutate([{ op: "create", model: "project_label", data }], () => {
      engine.collections.project_label.insert(label);
    })
    .catch(() => {});
  return label;
}
