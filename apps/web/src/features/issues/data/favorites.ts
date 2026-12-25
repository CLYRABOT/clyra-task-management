/** Favorites and favorite folders: reads and optimistic writes over the synced store. */
import {
  type FavoriteTarget,
  favoriteMatches,
  newId,
  type SyncedFavorite,
  type SyncedFavoriteFolder,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

const bySort = <T extends { sortOrder: number; createdAt: string }>(a: T, b: T) =>
  a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);

export function useFavorites(workspaceId: string): SyncedFavorite[] {
  const all = useSelector(issuesStore, (s) => s.favorites);
  return useMemo(
    () => all.filter((f) => f.workspaceId === workspaceId).sort(bySort),
    [all, workspaceId],
  );
}

export function useFavoriteFolders(workspaceId: string): SyncedFavoriteFolder[] {
  const all = useSelector(issuesStore, (s) => s.favoriteFolders);
  return useMemo(
    () => all.filter((f) => f.workspaceId === workspaceId).sort(bySort),
    [all, workspaceId],
  );
}

/** The viewer's favorite for `target`, if they starred it. */
export function useFavoriteFor(
  workspaceId: string,
  target: FavoriteTarget | null,
): SyncedFavorite | undefined {
  const favorites = useFavorites(workspaceId);
  return useMemo(
    () => (target ? favorites.find((f) => favoriteMatches(f, target)) : undefined),
    [favorites, target],
  );
}

/** One past the last top-level item (favorites and folders share that order). */
function nextTopSortOrder(workspaceId: string, folderId: string | null): number {
  const s = issuesStore.state;
  const orders = [
    ...s.favorites
      .filter((f) => f.workspaceId === workspaceId && f.folderId === folderId)
      .map((f) => f.sortOrder),
    ...(folderId
      ? []
      : s.favoriteFolders.filter((f) => f.workspaceId === workspaceId).map((f) => f.sortOrder)),
  ];
  return Math.max(0, ...orders) + 1;
}

function targetColumns(target: FavoriteTarget) {
  return {
    kind: target.kind,
    issueId: target.kind === "issue" ? target.issueId : null,
    projectId: target.kind === "project" ? target.projectId : null,
    initiativeId: target.kind === "initiative" ? target.initiativeId : null,
    cycleId: target.kind === "cycle" ? target.cycleId : null,
    teamId: target.kind === "team_issues" ? target.teamId : null,
    documentId: target.kind === "document" ? target.documentId : null,
    viewId: target.kind === "view" ? target.viewId : null,
    view: target.kind === "team_issues" || target.kind === "page" ? target.view : null,
  };
}

export function addFavorite(workspaceId: string, target: FavoriteTarget): Promise<void> {
  const engine = engineFor(workspaceId);
  const id = newId();
  const sortOrder = nextTopSortOrder(workspaceId, null);
  const row: SyncedFavorite = {
    id,
    workspaceId,
    userId: issuesStore.state.viewerId[workspaceId] ?? "",
    folderId: null,
    sortOrder,
    ...targetColumns(target),
    createdAt: new Date().toISOString(),
  };
  return engine.mutate(
    [{ op: "create", model: "favorite", data: { id, target, sortOrder } }],
    () => {
      engine.collections.favorite.insert(row);
    },
  );
}

export function removeFavorite(workspaceId: string, id: string): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "delete", model: "favorite", id }], () => {
    engine.collections.favorite.delete(id);
  });
}

/** Star or unstar `target`. */
export function toggleFavorite(workspaceId: string, target: FavoriteTarget): Promise<void> {
  const existing = issuesStore.state.favorites.find(
    (f) => f.workspaceId === workspaceId && favoriteMatches(f, target),
  );
  return existing ? removeFavorite(workspaceId, existing.id) : addFavorite(workspaceId, target);
}

/** Move into a folder (or out with null) and/or to a place in the list. */
export function moveFavorite(
  workspaceId: string,
  id: string,
  to: { folderId: string | null; sortOrder?: number },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const sortOrder = to.sortOrder ?? nextTopSortOrder(workspaceId, to.folderId);
  const patch = { folderId: to.folderId, sortOrder };
  return engine.mutate([{ op: "update", model: "favorite", id, data: patch }], () => {
    engine.collections.favorite.update(id, (d: Draft) => {
      Object.assign(d, patch);
    });
  });
}

/** Creates an empty folder at the end of the list; returns its id. */
export function createFavoriteFolder(workspaceId: string, name: string): string {
  const engine = engineFor(workspaceId);
  const id = newId();
  const sortOrder = nextTopSortOrder(workspaceId, null);
  const row: SyncedFavoriteFolder = {
    id,
    workspaceId,
    userId: issuesStore.state.viewerId[workspaceId] ?? "",
    name: name.trim(),
    sortOrder,
    createdAt: new Date().toISOString(),
  };
  void engine
    .mutate([{ op: "create", model: "favorite_folder", data: { id, name, sortOrder } }], () => {
      engine.collections.favorite_folder.insert(row);
    })
    .catch(() => {});
  return id;
}

export function updateFavoriteFolder(
  workspaceId: string,
  id: string,
  patch: { name?: string; sortOrder?: number },
): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "favorite_folder", id, data: patch }], () => {
    engine.collections.favorite_folder.update(id, (d: Draft) => {
      Object.assign(d, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() });
    });
  });
}

/** Deletes a folder; its favorites move to the top level, in the folder's place. */
export function deleteFavoriteFolder(workspaceId: string, id: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  const folder = s.favoriteFolders.find((f) => f.id === id);
  const inside = s.favorites.filter((f) => f.folderId === id).sort(bySort);
  return engine.mutate([{ op: "delete", model: "favorite_folder", id }], () => {
    // Mirrors the server: spread over the folder's slot, keeping their order.
    inside.forEach((f, i) => {
      engine.collections.favorite.update(f.id, (d: Draft) => {
        Object.assign(d, {
          folderId: null,
          sortOrder: (folder?.sortOrder ?? 0) + i / (inside.length + 1),
        });
      });
    });
    engine.collections.favorite_folder.delete(id);
  });
}
