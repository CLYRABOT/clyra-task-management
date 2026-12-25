/** A view's icon: its emoji when set, else the kind's icon in the view's colour. */
import type { SyncedView, ViewKind } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Box, Layers, Target } from "lucide-react";

const KIND_ICON = { issue: Layers, project: Box, initiative: Target } as const;

export function ViewIcon({
  view,
  className,
}: {
  view: Pick<SyncedView, "icon" | "color"> & { kind: ViewKind };
  className?: string;
}) {
  if (view.icon)
    return (
      <span
        aria-hidden="true"
        className={cn("flex size-4 shrink-0 items-center justify-center text-[13px]", className)}
      >
        {view.icon}
      </span>
    );
  const Icon = KIND_ICON[view.kind];
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      style={{ color: view.color ?? "var(--muted-foreground)" }}
    />
  );
}
