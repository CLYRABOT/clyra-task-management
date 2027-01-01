/**
 * One sync engine per open workspace, mirrored into the issues store the hooks read from.
 * Collections include optimistic changes, so the UI updates instantly and rolls back on rejection.
 */

import {
  combineSources,
  createSyncEngine,
  deleteLocalDbs,
  emptySource,
  type RowSource,
  type StoredModel,
  type SyncEngine,
  SyncRejectedError,
  type SyncStatus,
  timed,
} from "@clyra/sync-client";
import { toast } from "@clyra/ui/components/sonner";
import { useMemo, useSyncExternalStore } from "react";
import { type IssuesState, issuesStore } from "./store.ts";

// A caller that catches a rejected change shows its own message; one nobody catches gets a toast
// here. Toasting in onReject as well would show the message twice.
if (typeof window !== "undefined")
  window.addEventListener("unhandledrejection", (e) => {
    if (!(e.reason instanceof SyncRejectedError)) return;
    e.preventDefault();
    toast.error(e.reason.message);
  });

type StoreKey = Exclude<keyof IssuesState, "loaded" | "viewerId">;

const MODEL_TO_KEY = {
  team: "teams",
  workflow_state: "states",
  issue: "issues",
  label: "labels",
  issue_label: "issueLabels",
  user: "users",
  issue_relation: "relations",
  issue_reaction: "reactions",
  comment: "comments",
  comment_reaction: "commentReactions",
  project: "projects",
  project_milestone: "milestones",
  project_dependency: "projectDependencies",
  project_label: "projectLabels",
  project_update: "projectUpdates",
  project_update_reaction: "projectUpdateReactions",
  cycle: "cycles",
  team_member: "teamMembers",
  team_resource: "teamResources",
  initiative: "initiatives",
  initiative_parent: "initiativeParents",
  initiative_project: "initiativeProjects",
  initiative_update: "initiativeUpdates",
  initiative_update_reaction: "initiativeUpdateReactions",
  favorite: "favorites",
  favorite_folder: "favoriteFolders",
  subscription: "subscriptions",
  team_notification_setting: "teamNotificationSettings",
  notification: "notifications",
  document: "documents",
  document_member: "documentMembers",
  document_view: "documentViews",
  document_pin: "documentPins",
  reminder: "reminders",
  view: "views",
  view_subscription: "viewSubscriptions",
} as const satisfies Partial<Record<keyof SyncEngine["collections"], StoreKey>>;

const engines = new Map<string, SyncEngine>();

// Hooks that read row sources re-pick them when a workspace's engine opens or closes.
let enginesVersion = 0;
const enginesListeners = new Set<() => void>();
function enginesChanged() {
  enginesVersion++;
  for (const l of enginesListeners) l();
}
const subscribeEngines = (l: () => void) => {
  enginesListeners.add(l);
  return () => {
    enginesListeners.delete(l);
  };
};

/**
 * The row source of a model (design 04 §4.2), for the hooks in @clyra/sync-react: one
 * workspace's, or every open workspace's when only a row id is known (ids are unique).
 */
export function useSource<R extends { id: string }>(
  model: StoredModel,
  workspaceId?: string,
): RowSource<R> {
  const version = useSyncExternalStore(
    subscribeEngines,
    () => enginesVersion,
    () => 0,
  );
  return useMemo(() => {
    // `version` changes when the set of open engines does.
    void version;
    if (workspaceId)
      return (
        (engines.get(workspaceId)?.source(model) as RowSource<R> | undefined) ?? emptySource<R>()
      );
    return combineSources([...engines.values()].map((e) => e.source(model) as RowSource<R>));
  }, [version, model, workspaceId]);
}

type InvitationsListener = (scope: "mine" | "workspace", workspaceId: string) => void;
const invitationsListeners = new Set<InvitationsListener>();

/** Hear when your invitations, or the ones an open workspace sent, change on the server. */
export function onInvitationsChanged(fn: InvitationsListener) {
  invitationsListeners.add(fn);
  return () => {
    invitationsListeners.delete(fn);
  };
}

/** Copy one collection into the store, replacing only this workspace's rows. */
function mirror(workspaceId: string, engine: SyncEngine) {
  for (const [model, key] of Object.entries(MODEL_TO_KEY) as [
    keyof typeof MODEL_TO_KEY,
    StoreKey,
  ][]) {
    const collection = engine.collections[model];
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      // Measured for CE1: the copy plus every selector that re-runs on the new state.
      timed(`store.mirror.${model}`, () => {
        const rows = collection.toArray as unknown as IssuesState[StoreKey];
        issuesStore.setState((s) => ({
          ...s,
          [key]: [
            ...(s[key] as { workspaceId: string }[]).filter((r) => r.workspaceId !== workspaceId),
            ...rows,
          ],
        }));
      });
    };
    // Many changes in one tick (a delta, a bootstrap) become one store update.
    collection.subscribeChanges(
      () => {
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(flush);
      },
      { includeInitialState: true },
    );
  }
}

export function engineFor(workspaceId: string): SyncEngine {
  let engine = engines.get(workspaceId);
  if (engine) return engine;
  engine = createSyncEngine({
    workspaceId,
    // Known once the workspace layout has loaded `me`; with it the engine keeps a local copy.
    userId: issuesStore.state.viewerId[workspaceId],
    onUnauthorized: () => window.location.assign("/login"),
    onReloadRequired: () => window.location.reload(),
    // The app root sends the user on to another workspace they belong to, or to onboarding.
    onAccessLost: () => window.location.assign("/"),
    onInvitations: (scope) => {
      for (const fn of invitationsListeners) fn(scope, workspaceId);
    },
  });
  engines.set(workspaceId, engine);
  enginesChanged();
  mirror(workspaceId, engine);
  return engine;
}

export function waitUntilReady(engine: SyncEngine): Promise<void> {
  if (engine.getStatus().ready) return Promise.resolve();
  return new Promise((resolve) => {
    const off = engine.subscribe(() => {
      if (!engine.getStatus().ready) return;
      off();
      resolve();
    });
  });
}

const OFFLINE: SyncStatus = {
  ready: false,
  connection: "connecting",
  pending: 0,
  isLeader: false,
  online: [],
};

/** Connection, pending changes and who's online, for the header. */
export function useSyncStatus(workspaceId: string | undefined): SyncStatus {
  const engine = workspaceId ? engines.get(workspaceId) : undefined;
  return useSyncExternalStore(
    (cb) => engine?.subscribe(cb) ?? (() => {}),
    () => engine?.getStatus() ?? OFFLINE,
    () => OFFLINE,
  );
}

/** Close every engine and delete this browser's local copies (sign-out). */
export async function disposeEngines() {
  for (const e of engines.values()) e.dispose();
  engines.clear();
  enginesChanged();
  await deleteLocalDbs().catch(() => {});
}
