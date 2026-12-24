/** One initiative in the list: tree indent and chevron, then a link holding the cells. */
import { initiativeIdentifier } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { InitiativeRow as Row } from "../../model/rows.ts";
import type { DisplayProperty } from "../../model/view-config.ts";
import { InitiativeIcon } from "../initiative-bits.tsx";
import type { Column } from "./columns.tsx";

/** Room for the chevron, plus 1.25rem per nesting level. */
export const indentWidth = (depth: number) => `calc(2.25rem + ${depth * 1.25}rem)`;

export function InitiativeRow({
  row,
  columns,
  properties,
  lookups,
  collapsed,
  onToggle,
  workspaceKey,
}: {
  row: Row;
  columns: Column[];
  properties: readonly DisplayProperty[];
  lookups: InitiativeLookups;
  collapsed: boolean;
  onToggle: () => void;
  workspaceKey: string;
}) {
  const { initiative } = row.facts;
  return (
    <li className={cn("group flex h-11 items-center", row.dimmed && "opacity-50")}>
      <span
        className="flex shrink-0 justify-end pr-1 pl-1.5 md:pl-3.5"
        style={{ width: indentWidth(row.depth) }}
      >
        {row.hasChildren && (
          <button
            type="button"
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${initiative.name}`}
            aria-expanded={!collapsed}
            onClick={onToggle}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronRight
              className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")}
              aria-hidden="true"
            />
          </button>
        )}
      </span>
      <Link
        to="/$workspace/initiative/$initiativeId"
        params={{ workspace: workspaceKey, initiativeId: initiative.id }}
        className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-md pr-3 text-[13px] outline-none hover:bg-accent/40 focus-visible:bg-accent/40 md:gap-4 md:pr-4"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          {properties.includes("id") && (
            <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
              {initiativeIdentifier(initiative.number)}
            </span>
          )}
          <InitiativeIcon initiative={initiative} />
          <span className="truncate font-medium">{initiative.name}</span>
          {properties.includes("description") && initiative.summary && (
            <span className="hidden truncate text-muted-foreground lg:inline">
              {initiative.summary}
            </span>
          )}
        </span>
        {columns.map((c) => (
          <span
            key={c.id}
            className={cn(
              "shrink-0 items-center md:flex",
              c.mobile ? "flex max-md:w-auto" : "hidden",
              c.className,
            )}
          >
            {c.render(row.facts, lookups)}
          </span>
        ))}
      </Link>
    </li>
  );
}
