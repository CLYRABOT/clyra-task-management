/** An initiative view's body (V6): the initiatives list with the view's filter and display. */

import { useMemo } from "react";
import { SavedInitiativesList } from "#/features/initiatives/index.ts";
import { updateView } from "#/features/issues/index.ts";
import { combineFilters } from "../model/temp-filter.ts";
import { DetailsPanel } from "./details-panel.tsx";
import { TempFilterBar } from "./temp-filter-bar.tsx";
import type { ViewBodyProps } from "./view-body.ts";

export function ViewInitiatives({ view, temp, setTemp, canEdit, meta, describe }: ViewBodyProps) {
  const filter = useMemo(() => combineFilters(view.filter, temp), [view.filter, temp]);
  const save = async () => {
    await updateView(view.workspaceId, view.id, { filter });
    setTemp(null);
  };
  return (
    <>
      <TempFilterBar
        temp={temp}
        describe={describe}
        onRemove={(i) => setTemp({ ...temp, children: temp.children.filter((_, j) => j !== i) })}
        onReset={() => setTemp(null)}
        onSave={canEdit ? () => void save() : undefined}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <SavedInitiativesList
            workspaceId={view.workspaceId}
            workspaceKey={meta.workspaceKey}
            filter={filter}
            display={view.display}
          />
        </div>
        <DetailsPanel
          meta={meta.node}
          groups={[]}
          isActive={() => false}
          onQuickFilter={meta.onQuickFilter}
        />
      </div>
    </>
  );
}
