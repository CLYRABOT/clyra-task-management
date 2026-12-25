/**
 * The star on a view row. Unlike the page-title star it has no Alt+F shortcut: a list has many
 * of them, and the shortcut belongs to the page.
 */
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { Star } from "lucide-react";
import { useMemo } from "react";
import { toggleFavorite, useFavoriteFor } from "#/features/issues/index.ts";

export function ViewStar({ workspaceId, viewId }: { workspaceId: string; viewId: string }) {
  const target = useMemo(() => ({ kind: "view" as const, viewId }), [viewId]);
  const starred = Boolean(useFavoriteFor(workspaceId, target));
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-pressed={starred}
      aria-label={starred ? "Remove from favorites" : "Add to favorites"}
      // Rejections are toasted by the sync engine.
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void toggleFavorite(workspaceId, target).catch(() => {});
      }}
      className={cn(
        "size-7 shrink-0 text-muted-foreground aria-pressed:bg-transparent aria-pressed:hover:bg-accent",
        !starred && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      <Star
        aria-hidden="true"
        className={cn("size-3.5", starred && "fill-amber-400 text-amber-400")}
      />
    </Button>
  );
}
