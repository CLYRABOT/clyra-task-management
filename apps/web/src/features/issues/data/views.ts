/** Saved views (V2/V3): read from the replica, written through the sync engine. */
import {
  type CreateViewInput,
  newId,
  type SyncedView,
  type UpdateViewInput,
  type ViewFilterGroup,
  type ViewKind,
  type ViewScope,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

const byOrder = (a: SyncedView, b: SyncedView) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/** Views of one kind the viewer can see, in list order. */
export function useViews(workspaceId: string, kind?: ViewKind): SyncedView[] {
  const views = useSelector(issuesStore, (s) => s.views);
  return useMemo(
    () =>
      views
        .filter((v) => v.workspaceId === workspaceId && !v.deletedAt && (!kind || v.kind === kind))
        .sort(byOrder),
    [views, workspaceId, kind],
  );
}

export function useView(workspaceId: string, id: string): SyncedView | undefined {
  return useSelector(issuesStore, (s) =>
    s.views.find((v) => v.id === id && v.workspaceId === workspaceId),
  );
}

/** The viewer's subscription to a view, if any. */
export function useViewSubscription(workspaceId: string, viewId: string) {
  return useSelector(issuesStore, (s) =>
    s.viewSubscriptions.find(
      (v) =>
        v.workspaceId === workspaceId &&
        v.viewId === viewId &&
        v.userId === s.viewerId[workspaceId],
    ),
  );
}

function nextOrder(workspaceId: string, scope: ViewScope, teamId: string | null) {
  const top = issuesStore.state.views
    .filter(
      (v) =>
        v.workspaceId === workspaceId &&
        v.scope === scope &&
        (scope !== "team" || v.teamId === teamId),
    )
    .reduce((m, v) => Math.max(m, v.sortOrder), 0);
  return top + 1;
}

export function createView(
  workspaceId: string,
  input: Omit<CreateViewInput, "id"> & { id?: string },
): Promise<SyncedView> {
  const engine = engineFor(workspaceId);
  const viewer = issuesStore.state.viewerId[workspaceId] ?? null;
  const now = new Date().toISOString();
  const teamId = input.scope === "team" ? (input.teamId ?? null) : null;
  const row: SyncedView = {
    id: input.id ?? newId(),
    workspaceId,
    kind: input.kind,
    scope: input.scope,
    teamId,
    ownerId: viewer,
    creatorId: viewer,
    name: input.name.trim(),
    description: input.description ?? null,
    icon: input.icon ?? null,
    color: input.color ?? null,
    filter: input.filter as ViewFilterGroup,
    display: input.display ?? {},
    sortOrder: nextOrder(workspaceId, input.scope, teamId),
    contextual: input.contextual ?? false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  return engine
    .mutate([{ op: "create", model: "view", data: { ...input, id: row.id } }], () => {
      engine.collections.view.insert(row);
    })
    .then(() => row);
}

export function updateView(workspaceId: string, id: string, patch: UpdateViewInput) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "view", id, data: patch }], () => {
    engine.collections.view.update(id, (d: Draft) => {
      Object.assign(d, patch, { updatedAt: new Date().toISOString() });
    });
  });
}

export function deleteView(workspaceId: string, id: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "view", id }], () => {
    engine.collections.view.delete(id);
  });
}

/** Change who a view is for; the server answers with the row in its new place. */
export function moveView(
  workspaceId: string,
  id: string,
  scope: ViewScope,
  teamId?: string | null,
) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "move", model: "view", id, data: { scope, teamId } }], () => {});
}

export function duplicateView(
  workspaceId: string,
  id: string,
  opts: { scope?: ViewScope; teamId?: string | null; name?: string } = {},
) {
  const engine = engineFor(workspaceId);
  const copyId = newId();
  return engine
    .mutate([{ op: "duplicate", model: "view", id, data: { id: copyId, ...opts } }], () => {})
    .then(() => copyId);
}

export function subscribeView(
  workspaceId: string,
  viewId: string,
  choice: { onAdded: boolean; onDone: boolean },
) {
  const engine = engineFor(workspaceId);
  return engine.mutate(
    [{ op: "create", model: "view_subscription", data: { id: newId(), viewId, ...choice } }],
    () => {},
  );
}

export function unsubscribeView(workspaceId: string, subscriptionId: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "view_subscription", id: subscriptionId }], () => {
    engine.collections.view_subscription.delete(subscriptionId);
  });
}

/** Undo a delete: the server sends the row back. */
export function restoreView(workspaceId: string, id: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "restore", model: "view", id }], () => {});
}

export function setViewOwner(workspaceId: string, id: string, ownerId: string) {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "owner", model: "view", id, data: { ownerId } }], () => {
    engine.collections.view.update(id, (d: Draft) => {
      d.ownerId = ownerId;
    });
  });
}
