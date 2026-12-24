/**
 * App-wide inbox bits, mounted once in the shell: G then I opens the inbox, and the tab title
 * starts with the unread count, "(3) Issues · Clyra".
 */
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useUnreadNotificationCount } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const SEQUENCE_MS = 1000;
const PREFIX = /^\(\d+\) /;

export function InboxShortcuts() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const unread = useUnreadNotificationCount(workspace.id);

  const urlKey = useRef(workspace.urlKey);
  urlKey.current = workspace.urlKey;
  useEffect(() => {
    let pressedG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const key = e.key.toLowerCase();
      if (key === "g") {
        pressedG = Date.now();
        return;
      }
      if (key === "i" && Date.now() - pressedG < SEQUENCE_MS) {
        pressedG = 0;
        e.preventDefault();
        void navigate({ to: "/$workspace/inbox", params: { workspace: urlKey.current } });
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate]);

  // Routes set the title on navigation; keep the count in front of whatever they set.
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(PREFIX, "");
      const next = unread > 0 ? `(${unread}) ${base}` : base;
      if (next !== document.title) document.title = next;
    };
    apply();
    const title = document.querySelector("title");
    if (!title) return;
    const observer = new MutationObserver(apply);
    observer.observe(title, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      document.title = document.title.replace(PREFIX, "");
    };
  }, [unread]);

  return null;
}
