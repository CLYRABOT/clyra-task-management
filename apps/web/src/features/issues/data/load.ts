import { deleteLocalDbs } from "@clyra/sync-client";
import type { Me } from "#/shared/lib/queries.ts";
import { issuesStore } from "./store.ts";
import { engineFor, waitUntilReady } from "./sync.ts";

/**
 * Bootstraps a workspace into the local store before its screens render (the layout route
 * awaits it). After this, every screen reads local data and updates live.
 */
export async function ensureWorkspaceData(workspaceId: string, me: Me): Promise<void> {
  issuesStore.setState((s) => ({ ...s, viewerId: { ...s.viewerId, [workspaceId]: me.user.id } }));
  // A shared browser keeps nothing of the account that signed in before this one.
  void deleteLocalDbs({ keepUserId: me.user.id }).catch(() => {});
  await waitUntilReady(engineFor(workspaceId));
  issuesStore.setState((s) => ({ ...s, loaded: { ...s.loaded, [workspaceId]: true } }));
}

/** Key of the workspace's first team (by name), for the workspace index redirect. */
export function firstTeamKey(workspaceId: string): string | undefined {
  return issuesStore.state.teams
    .filter((t) => t.workspaceId === workspaceId)
    .sort((a, b) => a.name.localeCompare(b.name))[0]?.key;
}
