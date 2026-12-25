/** Subscriptions (who follows an issue, project or initiative) and the team bell settings. */
import {
  newId,
  type SubscriptionTarget,
  type SyncedSubscription,
  type SyncedTeamNotificationSetting,
  subscriptionMatches,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

function findSubscription(workspaceId: string, target: SubscriptionTarget) {
  return issuesStore.state.subscriptions.find(
    (s) => s.workspaceId === workspaceId && subscriptionMatches(s, target),
  );
}

/** Whether the viewer follows `target` (an inactive row means they unsubscribed). */
export function useIsSubscribed(workspaceId: string, target: SubscriptionTarget): boolean {
  return useSelector(issuesStore, (s) =>
    s.subscriptions.some(
      (x) => x.workspaceId === workspaceId && x.active && subscriptionMatches(x, target),
    ),
  );
}

/** Ids of the issues the viewer follows. */
export function useSubscribedIssueIds(workspaceId: string): Set<string> {
  const all = useSelector(issuesStore, (s) => s.subscriptions);
  return useMemo(
    () =>
      new Set(
        all
          .filter((s) => s.workspaceId === workspaceId && s.active && s.issueId)
          .map((s) => s.issueId as string),
      ),
    [all, workspaceId],
  );
}

/** Follow or stop following `target`. */
export function toggleSubscription(workspaceId: string, target: SubscriptionTarget): Promise<void> {
  const engine = engineFor(workspaceId);
  const existing = findSubscription(workspaceId, target);
  if (existing) {
    const patch = { active: !existing.active };
    return engine.mutate(
      [{ op: "update", model: "subscription", id: existing.id, data: patch }],
      () => {
        engine.collections.subscription.update(existing.id, (d: Draft) => {
          Object.assign(d, patch, { updatedAt: new Date().toISOString() });
        });
      },
    );
  }
  const id = newId();
  const now = new Date().toISOString();
  const row: SyncedSubscription = {
    id,
    workspaceId,
    userId: issuesStore.state.viewerId[workspaceId] ?? "",
    issueId: target.kind === "issue" ? target.issueId : null,
    projectId: target.kind === "project" ? target.projectId : null,
    initiativeId: target.kind === "initiative" ? target.initiativeId : null,
    documentId: target.kind === "document" ? target.documentId : null,
    reason: "manual",
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  return engine.mutate([{ op: "create", model: "subscription", data: { id, target } }], () => {
    engine.collections.subscription.insert(row);
  });
}

export function useTeamNotificationSetting(
  workspaceId: string,
  teamId: string,
): SyncedTeamNotificationSetting | undefined {
  return useSelector(issuesStore, (s) =>
    s.teamNotificationSettings.find((x) => x.workspaceId === workspaceId && x.teamId === teamId),
  );
}

/** Turn one of the team bell options on or off, creating the viewer's settings row if needed. */
export function setTeamNotificationSetting(
  workspaceId: string,
  teamId: string,
  patch: { issueAdded?: boolean; issueDone?: boolean },
): Promise<void> {
  const engine = engineFor(workspaceId);
  const existing = issuesStore.state.teamNotificationSettings.find(
    (x) => x.workspaceId === workspaceId && x.teamId === teamId,
  );
  if (existing)
    return engine.mutate(
      [{ op: "update", model: "team_notification_setting", id: existing.id, data: patch }],
      () => {
        engine.collections.team_notification_setting.update(existing.id, (d: Draft) => {
          Object.assign(d, patch, { updatedAt: new Date().toISOString() });
        });
      },
    );
  const id = newId();
  const row: SyncedTeamNotificationSetting = {
    id,
    workspaceId,
    userId: issuesStore.state.viewerId[workspaceId] ?? "",
    teamId,
    issueAdded: patch.issueAdded ?? false,
    issueDone: patch.issueDone ?? false,
    updatedAt: new Date().toISOString(),
  };
  return engine.mutate(
    [
      {
        op: "create",
        model: "team_notification_setting",
        data: { id, teamId, issueAdded: row.issueAdded, issueDone: row.issueDone },
      },
    ],
    () => {
      engine.collections.team_notification_setting.insert(row);
    },
  );
}
