import { Button } from "@clyra/ui/components/button";
import { Kbd } from "@clyra/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { Menu, PanelLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useEmbeddedHeader } from "#/shared/lib/embedded-header.tsx";
import { useHeaderSlot } from "#/shared/lib/header-slot.tsx";
import { setShell, useShell } from "#/shared/lib/shell-store.ts";

/**
 * Top row of the main panel. Owns the sidebar toggles so every page gets them: a menu button
 * on mobile (opens the sheet) and an expand button on desktop when the sidebar is collapsed.
 * Inside another page (EmbeddedHeaderProvider) it shows the host's controls instead.
 */
export function PageHeader({
  children,
  actions,
  className,
}: {
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const collapsed = useShell((s) => s.sidebarCollapsed);
  const slot = useHeaderSlot();
  const embedded = useEmbeddedHeader();
  return (
    <header
      className={cn("flex h-12 shrink-0 items-center gap-2 border-b px-3 md:px-4", className)}
    >
      {embedded ? (
        embedded.leading
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          className="-ml-1 size-7 text-muted-foreground md:hidden"
          aria-label="Open menu"
          onClick={() => setShell({ mobileNavOpen: true })}
        >
          <Menu className="size-4" aria-hidden="true" />
        </Button>
      )}
      {collapsed && !embedded && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-ml-1 hidden size-7 text-muted-foreground md:inline-flex"
              aria-label="Expand sidebar"
              onClick={() => setShell({ sidebarCollapsed: false })}
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="flex items-center gap-1.5">
            Expand sidebar <Kbd>[</Kbd>
          </TooltipContent>
        </Tooltip>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">{children}</div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      {embedded?.trailing && (
        <div className="flex shrink-0 items-center gap-1 border-l pl-2">{embedded.trailing}</div>
      )}
      {slot && (
        // Embedded on a phone, the host's controls need the room more than presence does.
        <div
          className={cn(
            "flex shrink-0 items-center gap-2 border-l pl-2 md:pl-3",
            embedded && "max-md:hidden",
          )}
        >
          {slot}
        </div>
      )}
    </header>
  );
}
