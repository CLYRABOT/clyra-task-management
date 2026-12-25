/** A view's icon: its own (an app icon in a colour, or an emoji), else its kind's icon. */
import type { SyncedView, ViewKind } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Box, Layers, Target } from "lucide-react";
import { ProjectIcon } from "#/features/issues/index.ts";

const KIND_ICON = { issue: Layers, project: Box, initiative: Target } as const;

export function ViewIcon({
  view,
  className,
}: {
  view: Pick<SyncedView, "icon" | "color"> & { kind: ViewKind };
  className?: string;
}) {
  if (view.icon) return <ProjectIcon project={view} className={cn("size-4", className)} />;
  const Icon = KIND_ICON[view.kind];
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      style={{ color: view.color ?? "var(--muted-foreground)" }}
    />
  );
}
