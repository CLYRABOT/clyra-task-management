/**
 * The bell in an issue, project or initiative header: follow it to get its notifications.
 * Shift+S toggles it, as in Linear.
 */
import type { SubscriptionTarget } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Bell, BellOff } from "lucide-react";
import { useEffect, useRef } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { toggleSubscription, useIsSubscribed } from "../data/subscriptions.ts";

export function SubscribeButton({ target }: { target: SubscriptionTarget }) {
  const workspace = useCurrentWorkspace();
  const subscribed = useIsSubscribed(workspace.id, target);
  // Rejections are toasted by the sync engine.
  const toggle = () => void toggleSubscription(workspace.id, target).catch(() => {});
  const latest = useRef(toggle);
  latest.current = toggle;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.code !== "KeyS") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]"))
        return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const Icon = subscribed ? Bell : BellOff;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-pressed={subscribed}
      aria-label={subscribed ? "Unsubscribe" : "Subscribe"}
      title={`${subscribed ? "Unsubscribe from" : "Subscribe to"} notifications (Shift+S)`}
      onClick={toggle}
      className="size-7 text-muted-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-accent"
    >
      <Icon
        aria-hidden="true"
        className={subscribed ? "size-4 fill-current" : "size-4 opacity-70"}
      />
    </Button>
  );
}
