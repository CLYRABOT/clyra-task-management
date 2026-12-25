/**
 * Label writes for the settings labels pages, optimistic like the other mutations: the local
 * row changes at once and the server's answer (or a rollback) follows through sync.
 */
import {
  type LabelPatch,
  newId,
  type ProjectLabelPatch,
  type SyncedIssueLabel,
  type SyncedLabel,
  type SyncedProjectLabel,
} from "@clyra/domain";
import { engineFor } from "./sync.ts";

export function createLabel(
  workspaceId: string,
  input: {
    name: string;
    color: string;
    teamId: string | null;
    isGroup?: boolean;
    parentId?: string | null;
    description?: string | null;
  },
): Promise<SyncedLabel> {
  const engine = engineFor(workspaceId);
  const label: SyncedLabel = {
    id: newId(),
    archivedAt: null,
    workspaceId,
    teamId: input.teamId,
    name: input.name.trim(),
    color: input.color.toLowerCase(),
    description: input.description?.trim() || null,
    parentId: input.parentId ?? null,
    isGroup: input.isGroup ?? false,
    createdAt: new Date().toISOString(),
  };
  const { workspaceId: _w, createdAt: _c, archivedAt: _a, ...data } = label;
  return engine
    .mutate([{ op: "create", model: "label", data }], () => {
      engine.collections.label.insert(label);
    })
    .then(() => label);
}

export function updateLabel(workspaceId: string, labelId: string, patch: LabelPatch) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "label", id: labelId, data: patch }], () => {
    engine.collections.label.update(labelId, (d) => {
      Object.assign(d, patch);
    });
  });
}

export function deleteLabel(workspaceId: string, labelId: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "label", id: labelId }], () => {
    for (const child of engine.collections.label.toArray)
      if (child.parentId === labelId)
        engine.collections.label.update(child.id, (d) => {
          d.parentId = null;
        });
    engine.collections.label.delete(labelId);
  });
}

/** Delete several labels in one transaction: all of them go, or none. */
export function deleteLabels(workspaceId: string, labelIds: string[]) {
  const engine = engineFor(workspaceId);
  const ids = new Set(labelIds);
  return engine.mutate(
    labelIds.map((id) => ({ op: "delete" as const, model: "label" as const, id })),
    () => {
      for (const child of engine.collections.label.toArray as unknown as SyncedLabel[])
        if (child.parentId && ids.has(child.parentId) && !ids.has(child.id))
          engine.collections.label.update(child.id, (d) => {
            d.parentId = null;
          });
      for (const id of ids) engine.collections.label.delete(id);
    },
  );
}

/**
 * Archive or unarchive labels. Mirrors the command: a group takes its labels along, and a label
 * coming back out of an archived group brings the group back too.
 */
export function archiveLabels(workspaceId: string, labelIds: string[], archived: boolean) {
  const engine = engineFor(workspaceId);
  const all = engine.collections.label.toArray as unknown as SyncedLabel[];
  const byId = new Map(all.map((l) => [l.id, l]));
  const affected = new Set<string>();
  for (const id of labelIds) {
    const l = byId.get(id);
    if (!l) continue;
    affected.add(id);
    if (l.isGroup) for (const c of all) if (c.parentId === id) affected.add(c.id);
    if (!archived && l.parentId) affected.add(l.parentId);
  }
  const at = archived ? new Date().toISOString() : null;
  return engine.mutate(
    labelIds.map((id) => ({
      op: "archive" as const,
      model: "label" as const,
      id,
      data: { archived },
    })),
    () => {
      for (const id of affected)
        if (!byId.get(id)?.archivedAt !== !at)
          engine.collections.label.update(id, (d) => {
            d.archivedAt = at;
          });
    },
  );
}

/**
 * Merge labels into `targetId`. Locally the sources and their issue links go at once; the target's
 * new links arrive from the server (it assigns their ids) before this resolves.
 */
export function mergeLabels(workspaceId: string, targetId: string, sourceIds: string[]) {
  const engine = engineFor(workspaceId);
  const sources = new Set(sourceIds.filter((id) => id !== targetId));
  return engine.mutate(
    [{ op: "merge", model: "label", id: targetId, data: { sourceIds: [...sources] } }],
    () => {
      for (const link of engine.collections.issue_label.toArray as unknown as SyncedIssueLabel[])
        if (sources.has(link.labelId)) engine.collections.issue_label.delete(link.id);
      for (const id of sources) engine.collections.label.delete(id);
    },
  );
}

/** Turn an unused, ungrouped label into a label group (the server refuses one that's on issues). */
export function convertLabelToGroup(workspaceId: string, labelId: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "convertToGroup", model: "label", id: labelId }], () => {
    engine.collections.label.update(labelId, (d) => {
      d.isGroup = true;
    });
  });
}

/**
 * Create a label group and move `labelIds` into it, as one transaction. The labels must share the
 * group's scope (`teamId`); groups among them are left where they are.
 */
export function createGroupWithLabels(
  workspaceId: string,
  group: { name: string; color: string; teamId: string | null },
  labelIds: string[],
): Promise<SyncedLabel> {
  const engine = engineFor(workspaceId);
  const label: SyncedLabel = {
    id: newId(),
    workspaceId,
    teamId: group.teamId,
    name: group.name.trim(),
    color: group.color.toLowerCase(),
    description: null,
    parentId: null,
    isGroup: true,
    archivedAt: null,
    createdAt: new Date().toISOString(),
  };
  const { workspaceId: _w, createdAt: _c, archivedAt: _a, ...data } = label;
  return engine
    .mutate(
      [
        { op: "create", model: "label", data },
        ...labelIds.map((id) => ({
          op: "update" as const,
          model: "label" as const,
          id,
          data: { parentId: label.id },
        })),
      ],
      () => {
        engine.collections.label.insert(label);
        for (const id of labelIds)
          engine.collections.label.update(id, (d) => {
            d.parentId = label.id;
          });
      },
    )
    .then(() => label);
}

export function updateProjectLabel(workspaceId: string, labelId: string, patch: ProjectLabelPatch) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "project_label", id: labelId, data: patch }], () => {
    engine.collections.project_label.update(labelId, (d) => {
      Object.assign(d, patch);
    });
  });
}

export function deleteProjectLabel(workspaceId: string, labelId: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "project_label", id: labelId }], () => {
    engine.collections.project_label.delete(labelId);
  });
}

export type { SyncedProjectLabel };
