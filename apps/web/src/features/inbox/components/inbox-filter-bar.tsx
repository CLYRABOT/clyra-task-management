/** The active inbox filters as chips ("Team is Nuro, vgfsd ×"), with Clear when there are any. */
import { X } from "lucide-react";
import {
  FACET_LABELS,
  INBOX_FACETS,
  type InboxFacet,
  type InboxFilters,
  setFacet,
} from "../model/filters.ts";
import type { FacetOption } from "./inbox-filter-menu.tsx";

export function InboxFilterBar({
  filters,
  options,
  onChange,
}: {
  filters: InboxFilters;
  options: Record<InboxFacet, FacetOption[]>;
  onChange: (f: InboxFilters) => void;
}) {
  const active = INBOX_FACETS.filter((f) => (filters[f]?.length ?? 0) > 0);
  if (active.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
      {active.map((facet) => {
        const values = filters[facet] ?? [];
        const labels = values.map(
          (v) => options[facet].find((o) => o.value === v && !o.values)?.label ?? "Unknown",
        );
        const text = labels.length > 2 ? `${labels.length} selected` : labels.join(", ");
        return (
          <span
            key={facet}
            className="flex h-6 items-center gap-1 rounded-md border pl-2 text-[12px] text-muted-foreground"
          >
            <span>{FACET_LABELS[facet]}</span>
            <span>{values.length > 1 ? "is any of" : "is"}</span>
            <span className="max-w-40 truncate text-foreground">{text}</span>
            <button
              type="button"
              aria-label={`Remove ${FACET_LABELS[facet]} filter`}
              onClick={() => onChange(setFacet(filters, facet, []))}
              className="flex h-full items-center rounded-r-md px-1 hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        );
      })}
      <button
        type="button"
        onClick={() => onChange({})}
        className="h-6 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        Clear
      </button>
    </div>
  );
}
