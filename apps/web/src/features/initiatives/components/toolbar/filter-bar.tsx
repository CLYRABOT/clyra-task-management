/**
 * The active filters under the toolbar: one chip per condition, a "+" to add another, and
 * Clear. A filter only the advanced builder can show (nested or OR groups) is one chip that
 * opens the builder.
 */
import { Button } from "@clyra/ui/components/button";
import { ListTree, Plus, X } from "lucide-react";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../model/facts.ts";
import {
  barConditions,
  conditionCount,
  type FilterGroup,
  isEmptyFilter,
} from "../../model/filters.ts";
import { clearFilter } from "../../store/view-store.ts";
import { FilterChip } from "./filter-chip.tsx";
import { plural } from "./filter-menu/field-options.tsx";
import { FilterMenu } from "./filter-menu/filter-menu.tsx";

export function FilterBar({
  workspaceId,
  filter,
  tabFacts,
  lookups,
  onAdvanced,
}: {
  workspaceId: string;
  filter: FilterGroup;
  tabFacts: readonly InitiativeFacts[];
  lookups: InitiativeLookups;
  onAdvanced: () => void;
}) {
  if (isEmptyFilter(filter)) return null;
  const chips = barConditions(filter);
  return (
    <section
      aria-label="Active filters"
      className="mx-3 mt-2 flex shrink-0 items-start gap-2 rounded-lg bg-subtle p-2 md:mx-4"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {chips ? (
          chips.map((c, i) => (
            <FilterChip
              // Conditions have no ids; position is their identity within the bar.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              key={i}
              condition={c}
              index={i}
              workspaceId={workspaceId}
              lookups={lookups}
            />
          ))
        ) : (
          <span className="inline-flex h-7 items-stretch divide-x overflow-hidden rounded-md border bg-background text-[12px]">
            <button
              type="button"
              onClick={onAdvanced}
              className="inline-flex items-center gap-1.5 px-2 hover:bg-accent"
            >
              <ListTree className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Advanced filter
              <span className="text-muted-foreground">
                · {plural(conditionCount(filter), "condition")}
              </span>
            </button>
            <button
              type="button"
              aria-label="Remove advanced filter"
              onClick={() => clearFilter(workspaceId)}
              className="inline-flex items-center px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        )}
        <FilterMenu
          workspaceId={workspaceId}
          filter={filter}
          tabFacts={tabFacts}
          lookups={lookups}
          onAdvanced={onAdvanced}
          align="start"
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground"
            aria-label="Add filter"
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </Button>
        </FilterMenu>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 px-2 text-[12px]"
        onClick={() => clearFilter(workspaceId)}
      >
        Clear
      </Button>
    </section>
  );
}
