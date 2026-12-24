/**
 * Label writes for the settings labels pages, optimistic like the other mutations: the local
 * row changes at once and the server's answer (or a rollback) follows through sync.
 */
import {
  type LabelPatch,
  newId,
  type ProjectLabelPatch,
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
    workspaceId,
    teamId: input.teamId,
    name: input.name.trim(),
    color: input.color.toLowerCase(),
    description: input.description?.trim() || null,
    parentId: input.parentId ?? null,
    isGroup: input.isGroup ?? false,
    createdAt: new Date().toISOString(),
  };
  const { workspaceId: _w, createdAt: _c, ...data } = label;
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
