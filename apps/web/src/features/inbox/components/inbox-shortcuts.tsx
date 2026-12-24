/**
 * App-wide inbox bits, mounted once in the shell: G then I opens the inbox, and the tab title
 * starts with the unread count, "(3) Issues · Clyra".
 */
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useUnreadNotificationCount } from "#/features/issues/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const PREFIX = /^\(\d+\) /;

export function InboxShortcuts() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const unread = useUnreadNotificationCount(workspace.id);

  useShortcut({ id: "go-inbox", keys: "g i", label: "Go to inbox", group: "Navigation" }, () => {
    void navigate({ to: "/$workspace/inbox", params: { workspace: workspace.urlKey } });
  });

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
