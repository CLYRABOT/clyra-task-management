/**
 * The inbox's keys: J/K or the arrows to move, U read/unread, Alt+U all read, Backspace delete,
 * Shift+Backspace delete read, H snooze, F filter, Esc close.
 */
import { type RefObject, useEffect, useRef } from "react";
import { deleteReadNotifications, markAllNotificationsRead } from "#/features/issues/index.ts";
import type { InboxRow as Row } from "../model/rows.ts";

/**
 * Inbox keys act only from the list pane or with nothing focused: in the embedded issue, Backspace
 * and letters belong to whatever has focus there.
 */
function ownsKey(target: EventTarget | null, listPane: HTMLElement | null) {
  const el = target as HTMLElement | null;
  if (!el || el === document.body) return true;
  if (el.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]"))
    return false;
  return Boolean(listPane?.contains(el));
}

export type InboxKeyActions = {
  rows: Row[];
  current: Row | undefined;
  select: (key: string | undefined) => void;
  remove: (row: Row) => void;
  toggleRead: (row: Row) => void;
  openSnooze: () => void;
  openFilter: () => void;
};

export function useInboxKeys(
  workspaceId: string,
  listPane: RefObject<HTMLElement | null>,
  actions: InboxKeyActions,
) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.defaultPrevented || !ownsKey(e.target, listPane.current))
        return;
      const { rows, current, select, remove, toggleRead, openSnooze, openFilter } = latest.current;
      const index = current ? rows.indexOf(current) : -1;
      const move = (by: number) => {
        const next = rows[Math.min(rows.length - 1, Math.max(0, index + by))];
        if (next) select(next.key);
      };
      if (e.altKey) {
        if (e.code === "KeyU") {
          e.preventDefault();
          void markAllNotificationsRead(workspaceId).catch(() => {});
        }
        return;
      }
      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          move(index === -1 ? 0 : 1);
          return;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          move(index === -1 ? 0 : -1);
          return;
        case "u":
          if (current) {
            e.preventDefault();
            toggleRead(current);
          }
          return;
        case "h":
          if (current) {
            e.preventDefault();
            openSnooze();
          }
          return;
        case "f":
          e.preventDefault();
          openFilter();
          return;
        case "Backspace":
        case "Delete":
          if (e.shiftKey) {
            e.preventDefault();
            void deleteReadNotifications(workspaceId).catch(() => {});
          } else if (current) {
            e.preventDefault();
            remove(current);
          }
          return;
        case "Escape":
          if (current) select(undefined);
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspaceId, listPane]);
}
