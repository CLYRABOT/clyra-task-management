/** Active / Planned / All initiatives, as links so each tab has its own URL. */
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { INITIATIVE_TABS, type InitiativeTab } from "../../model/view-config.ts";

export function ViewTabs({ tab, workspaceKey }: { tab: InitiativeTab; workspaceKey: string }) {
  return (
    <nav aria-label="Initiative views" className="flex min-w-0 gap-1 overflow-x-auto">
      {INITIATIVE_TABS.map((t) => (
        <Link
          key={t.id}
          to="/$workspace/initiatives"
          params={{ workspace: workspaceKey }}
          search={{ tab: t.id }}
          aria-current={t.id === tab ? "page" : undefined}
          className={cn(
            "inline-flex h-7 shrink-0 items-center rounded-full border border-transparent px-3 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
            t.id === tab && "border-border bg-accent text-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
