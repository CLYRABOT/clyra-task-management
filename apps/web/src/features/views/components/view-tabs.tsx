/** Issues · Projects · Initiatives · Dashboards, as links so each tab has its own URL. */
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { VIEW_TABS, type ViewTab } from "../model/sections.ts";

const tabClass =
  "inline-flex h-7 shrink-0 items-center rounded-full border border-transparent px-3 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";

export function ViewTabs({
  tab,
  workspaceKey,
  teamKey,
  showInitiatives,
}: {
  tab: ViewTab;
  workspaceKey: string;
  teamKey?: string;
  showInitiatives: boolean;
}) {
  const tabs = VIEW_TABS.filter(
    (t) => (t.id !== "initiatives" || showInitiatives) && (!teamKey || t.id !== "dashboards"),
  );
  return (
    <nav aria-label="View types" className="flex min-w-0 gap-1 overflow-x-auto">
      {tabs.map((t) => {
        const className = cn(tabClass, t.id === tab && "border-border bg-accent text-foreground");
        const current = t.id === tab ? ("page" as const) : undefined;
        return teamKey ? (
          <Link
            key={t.id}
            to="/$workspace/team/$teamKey/views"
            params={{ workspace: workspaceKey, teamKey }}
            search={{ tab: t.id as Exclude<ViewTab, "dashboards"> }}
            aria-current={current}
            className={className}
          >
            {t.label}
          </Link>
        ) : (
          <Link
            key={t.id}
            to="/$workspace/views"
            params={{ workspace: workspaceKey }}
            search={{ tab: t.id }}
            aria-current={current}
            className={className}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
