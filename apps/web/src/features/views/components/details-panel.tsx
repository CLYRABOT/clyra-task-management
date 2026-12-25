/**
 * The view details panel: who owns the view and who sees it, then counts by property. Each
 * count is a quick filter: click it to narrow the view to that value, click again to undo.
 */
import { cn } from "@clyra/ui/lib/utils";
import type { ReactNode } from "react";
import type { CountRow } from "../model/counts.ts";

export type CountGroup = { title: string; field: string; rows: CountRow[] };

export function DetailsPanel({
  meta,
  groups,
  isActive,
  onQuickFilter,
}: {
  meta: ReactNode;
  groups: CountGroup[];
  isActive: (field: string, value: string) => boolean;
  onQuickFilter: (field: string, value: string) => void;
}) {
  return (
    <aside
      aria-label="View details"
      className="hidden w-72 shrink-0 flex-col gap-5 overflow-y-auto border-l px-4 py-4 text-sm lg:flex"
    >
      <div className="flex flex-col gap-1.5 text-[13px]">{meta}</div>
      {groups.map((g) =>
        g.rows.length === 0 ? null : (
          <section key={g.field} aria-label={g.title} className="flex flex-col gap-0.5">
            <h3 className="mb-1 text-[12px] font-medium text-muted-foreground">{g.title}</h3>
            {g.rows.slice(0, 12).map((r) => {
              const active = isActive(g.field, r.value);
              return (
                <button
                  key={r.value}
                  type="button"
                  aria-pressed={active}
                  title={active ? "Remove this filter" : `Show only ${r.label}`}
                  onClick={() => onQuickFilter(g.field, r.value)}
                  className={cn(
                    "flex h-7 items-center justify-between gap-2 rounded-md px-2 text-left text-[13px] hover:bg-accent",
                    active && "bg-accent font-medium",
                  )}
                >
                  <span className="truncate">{r.label}</span>
                  <span className="text-muted-foreground tabular-nums">{r.count}</span>
                </button>
              );
            })}
          </section>
        ),
      )}
    </aside>
  );
}

export function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="w-20 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}
