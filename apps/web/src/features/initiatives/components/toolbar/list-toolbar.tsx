/** The row under the header: view tabs on the left, filter and display options on the right. */
import type { ViewFilterGroup } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { ListFilter } from "lucide-react";
import { SaveViewButton } from "#/shared/lib/save-view-slot.tsx";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../model/facts.ts";
import { conditionCount } from "../../model/filters.ts";
import { type InitiativeTab, tabStatuses } from "../../model/view-config.ts";
import type { InitiativesView } from "../../store/view-store.ts";
import { DisplayMenu } from "./display-menu.tsx";
import { FilterMenu } from "./filter-menu/filter-menu.tsx";
import { ViewTabs } from "./view-tabs.tsx";

export function ListToolbar({
  workspaceId,
  workspaceKey,
  tab,
  view,
  tabFacts,
  lookups,
  onAdvanced,
}: {
  workspaceId: string;
  workspaceKey: string;
  tab: InitiativeTab;
  view: InitiativesView;
  tabFacts: readonly InitiativeFacts[];
  lookups: InitiativeLookups;
  onAdvanced: () => void;
}) {
  const count = conditionCount(view.filter);
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 py-2 md:px-4">
      <div className="min-w-0 flex-1">
        <ViewTabs tab={tab} workspaceKey={workspaceKey} />
      </div>
      <FilterMenu
        workspaceId={workspaceId}
        filter={view.filter}
        tabFacts={tabFacts}
        lookups={lookups}
        onAdvanced={onAdvanced}
        shortcut
      >
        <Button
          variant="outline"
          size="sm"
          aria-label={count ? `Filter (${count} active)` : "Filter"}
          className={cn(
            "h-7 gap-1.5 rounded-full px-2 text-muted-foreground",
            count > 0 && "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15",
          )}
        >
          <ListFilter className="size-3.5" aria-hidden="true" />
          {count > 0 && <span className="text-[12px] tabular-nums">{count}</span>}
        </Button>
      </FilterMenu>
      <DisplayMenu workspaceId={workspaceId} view={view} />
      <SaveViewButton
        kind="initiative"
        filter={tabViewFilter(tab, view)}
        display={{ grouping: view.grouping, ordering: view.ordering, properties: view.properties }}
        enabled={count > 0}
      />
    </div>
  );
}

/** The tab's statuses (All needs none) and the filter, as one saved filter. */
function tabViewFilter(tab: InitiativeTab, view: InitiativesView): ViewFilterGroup {
  const status = tab === "all" ? [] : [...tabStatuses(tab)];
  return {
    kind: "group",
    combinator: "and",
    children: [
      ...(status.length
        ? [{ kind: "set" as const, field: "status", op: "is" as const, values: status }]
        : []),
      ...(view.filter.children.length ? [view.filter] : []),
    ],
  };
}
