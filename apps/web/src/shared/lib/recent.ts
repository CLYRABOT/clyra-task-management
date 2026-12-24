import { useSyncExternalStore } from "react";

/**
 * Recently opened issues and recent searches, kept in this browser only (per account and
 * workspace). Losing them costs nothing, so there's no server copy.
 */
type Kind = "issues" | "searches";
const LIMITS: Record<Kind, number> = { issues: 50, searches: 10 };
const listeners = new Set<() => void>();
const cache = new Map<string, string[]>();

const keyOf = (kind: Kind, userId: string, workspaceId: string) =>
  `clyra:recent-${kind}:${userId}:${workspaceId}`;

function read(key: string): string[] {
  const hit = cache.get(key);
  if (hit) return hit;
  let list: string[] = [];
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(raw)) list = raw.filter((x): x is string => typeof x === "string");
  } catch {
    // Unreadable or blocked storage: start empty.
  }
  cache.set(key, list);
  return list;
}

function write(key: string, list: string[]) {
  cache.set(key, list);
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Storage full or blocked: keep the in-memory list.
  }
  for (const l of listeners) l();
}

/** Put `value` first, drop duplicates, keep the newest N. */
export function pushRecent(kind: Kind, userId: string, workspaceId: string, value: string) {
  const v = value.trim();
  if (!v) return;
  const key = keyOf(kind, userId, workspaceId);
  const list = read(key);
  if (list[0] === v) return;
  write(key, [v, ...list.filter((x) => x !== v)].slice(0, LIMITS[kind]));
}

export function clearRecent(kind: Kind, userId: string, workspaceId: string) {
  write(keyOf(kind, userId, workspaceId), []);
}

export function useRecent(kind: Kind, userId: string, workspaceId: string): string[] {
  const key = keyOf(kind, userId, workspaceId);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => read(key),
    () => [],
  );
}
