/**
 * The star beside a page title: adds the page (or the thing it shows) to the sidebar
 * favorites. Alt+F toggles it; only one star is on a page at a time.
 */
import type { FavoriteTarget } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { Star } from "lucide-react";
import { useEffect, useRef } from "react";
import { toggleFavorite, useFavoriteFor } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function FavoriteStar({
  target,
  className,
}: {
  target: FavoriteTarget;
  className?: string;
}) {
  const workspace = useCurrentWorkspace();
  const favorite = useFavoriteFor(workspace.id, target);
  const starred = Boolean(favorite);
  // Rejections are toasted by the sync engine.
  const toggle = () => void toggleFavorite(workspace.id, target).catch(() => {});
  const latest = useRef(toggle);
  latest.current = toggle;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code, not e.key: Alt+F types "ƒ" on a Mac keyboard.
      if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== "KeyF") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-pressed={starred}
      aria-label={starred ? "Remove from favorites" : "Add to favorites"}
      title={`${starred ? "Remove from" : "Add to"} favorites (Alt+F)`}
      onClick={toggle}
      // The filled star shows the state; no pressed background, so it never reads as hover.
      className={cn(
        "size-6 shrink-0 text-muted-foreground aria-pressed:bg-transparent aria-pressed:hover:bg-accent",
        className,
      )}
    >
      <Star
        aria-hidden="true"
        className={cn("size-3.5", starred && "fill-amber-400 text-amber-400")}
      />
    </Button>
  );
}
