/** The inbox: the viewer's notifications, read and changed through the synced store. */
import { isNotificationVisible, type MutateOp, type SyncedNotification } from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useEffect, useMemo, useState } from "react";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

/** Server transactions hold at most 100 ops. */
const CHUNK = 100;

/** Re-renders every minute, so snoozed notifications come back on time. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** The viewer's notifications in this workspace, newest first. */
export function useNotifications(workspaceId: string): SyncedNotification[] {
  const all = useSelector(issuesStore, (s) => s.notifications);
  return useMemo(
    () =>
      all
        .filter((n) => n.workspaceId === workspaceId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [all, workspaceId],
  );
}

/** What a notification is about, as a key: one inbox row per issue, project or initiative. */
export function notificationSubject(n: SyncedNotification): string | null {
  if (n.issueId) return `issue:${n.issueId}`;
  if (n.projectId) return `project:${n.projectId}`;
  if (n.initiativeId) return `initiative:${n.initiativeId}`;
  return null;
}

/**
 * How many inbox rows (subjects) have something unread and are showing now. Subjects the replica
 * doesn't have (deleted, or out of reach) don't count, as they aren't listed.
 */
export function useUnreadNotificationCount(workspaceId: string): number {
  const notifications = useNotifications(workspaceId);
  const issues = useSelector(issuesStore, (s) => s.issues);
  const projects = useSelector(issuesStore, (s) => s.projects);
  const initiatives = useSelector(issuesStore, (s) => s.initiatives);
  const now = useMinuteClock();
  return useMemo(() => {
    const known = new Set([
      ...issues.map((i) => `issue:${i.id}`),
      ...projects.map((p) => `project:${p.id}`),
      ...initiatives.map((i) => `initiative:${i.id}`),
    ]);
    const unread = new Set<string>();
    for (const n of notifications) {
      const key = notificationSubject(n);
      if (key && !n.readAt && isNotificationVisible(n, now) && known.has(key)) unread.add(key);
    }
    return unread.size;
  }, [notifications, issues, projects, initiatives, now]);
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

async function updateMany(
  workspaceId: string,
  ids: readonly string[],
  patch: { readAt?: string | null; snoozedUntil?: string | null },
): Promise<void> {
  const engine = engineFor(workspaceId);
  for (const part of chunks(ids)) {
    const ops: MutateOp[] = part.map((id) => ({
      op: "update",
      model: "notification",
      id,
      data: patch,
    }));
    await engine.mutate(ops, () => {
      for (const id of part)
        engine.collections.notification.update(id, (d: Draft) => {
          Object.assign(d, patch);
        });
    });
  }
}

/** Mark read (or unread with `read: false`). */
export function markNotificationsRead(
  workspaceId: string,
  ids: readonly string[],
  read = true,
): Promise<void> {
  const byId = new Map(issuesStore.state.notifications.map((n) => [n.id, n]));
  // Only rows that change: marking an already-read notification read keeps its first time.
  const changing = ids.filter((id) => Boolean(byId.get(id)?.readAt) !== read);
  if (changing.length === 0) return Promise.resolve();
  return updateMany(workspaceId, changing, { readAt: read ? new Date().toISOString() : null });
}

/** Snooze until a time, or wake with null. */
export function snoozeNotifications(
  workspaceId: string,
  ids: readonly string[],
  until: Date | null,
): Promise<void> {
  return updateMany(workspaceId, ids, { snoozedUntil: until ? until.toISOString() : null });
}

export async function deleteNotifications(
  workspaceId: string,
  ids: readonly string[],
): Promise<void> {
  const engine = engineFor(workspaceId);
  for (const part of chunks(ids)) {
    const ops: MutateOp[] = part.map((id) => ({ op: "delete", model: "notification", id }));
    await engine.mutate(ops, () => {
      for (const id of part) engine.collections.notification.delete(id);
    });
  }
}

/** Alt+U: everything showing becomes read. */
export function markAllNotificationsRead(workspaceId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const now = Date.now();
  const readAt = new Date(now).toISOString();
  const targets = issuesStore.state.notifications.filter(
    (n) => n.workspaceId === workspaceId && !n.readAt && isNotificationVisible(n, now),
  );
  return engine.mutate([{ op: "bulk", model: "notification", data: { action: "readAll" } }], () => {
    for (const n of targets)
      engine.collections.notification.update(n.id, (d: Draft) => {
        d.readAt = readAt;
      });
  });
}

/** "Delete all" in the inbox menu: every notification goes, snoozed ones too. */
export function deleteAllNotifications(workspaceId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const targets = issuesStore.state.notifications.filter((n) => n.workspaceId === workspaceId);
  return engine.mutate(
    [{ op: "bulk", model: "notification", data: { action: "deleteAll" } }],
    () => {
      for (const n of targets) engine.collections.notification.delete(n.id);
    },
  );
}

/** Shift+Backspace: every read notification goes. */
export function deleteReadNotifications(workspaceId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const targets = issuesStore.state.notifications.filter(
    (n) => n.workspaceId === workspaceId && n.readAt,
  );
  return engine.mutate(
    [{ op: "bulk", model: "notification", data: { action: "deleteRead" } }],
    () => {
      for (const n of targets) engine.collections.notification.delete(n.id);
    },
  );
}
