/**
 * The initiatives list for a saved view (V6): the view's filter and display options, every
 * status (the filter says which), no inline composer.
 */
import type { ViewFilterGroup } from "@clyra/domain";
import { useMemo } from "react";
import { useInitiativeList } from "../../data/use-initiative-list.ts";
import type { FilterGroup } from "../../model/filters.ts";
import { initiativesViewFrom } from "../../store/view-store.ts";
import { InitiativesList } from "./initiatives-list.tsx";

export function SavedInitiativesList({
  workspaceId,
  workspaceKey,
  filter,
  display,
}: {
  workspaceId: string;
  workspaceKey: string;
  filter: ViewFilterGroup;
  display: Record<string, unknown>;
}) {
  const override = useMemo(
    () => initiativesViewFrom(display, filter as FilterGroup),
    [display, filter],
  );
  const data = useInitiativeList(workspaceId, "all", override);
  if (data.list.shown === 0)
    return (
      <p className="px-6 py-16 text-center text-sm text-muted-foreground">
        No initiatives match this view.
      </p>
    );
  return (
    <InitiativesList
      list={data.list}
      grouping={override.grouping}
      properties={override.properties}
      lookups={data.lookups}
      collapsed={data.collapsed}
      onToggle={data.toggleCollapsed}
      workspaceKey={workspaceKey}
    />
  );
}
