/**
 * The inbox filter menu: one submenu per facet (type, from, team, …), each option with how many
 * rows it would show. Typing in "Add Filter…" searches every facet's options at once. F opens it.
 */
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { cn } from "@clyra/ui/lib/utils";
import {
  BellDot,
  Box,
  Circle,
  FileText,
  ListFilter,
  SquareUser,
  Target,
  UserRound,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import {
  FACET_LABELS,
  INBOX_FACETS,
  type InboxFacet,
  type InboxFilters,
  setFacet,
  toggleFilter,
} from "../model/filters.ts";

export type FacetOption = {
  value: string;
  label: string;
  icon?: ReactNode;
  /** A shortcut that selects several values at once ("My teams"). */
  values?: string[];
  /** Heading shown above this option (and the ones after it). */
  heading?: string;
};

const FACET_ICONS: Record<InboxFacet, ReactNode> = {
  type: <BellDot aria-hidden="true" />,
  from: <UserRound aria-hidden="true" />,
  team: <SquareUser aria-hidden="true" />,
  project: <Box aria-hidden="true" />,
  document: <FileText aria-hidden="true" />,
  initiative: <Target aria-hidden="true" />,
  priority: <PriorityIcon level={2} className="size-4" />,
  statusType: <Circle aria-hidden="true" />,
};

const countLabel = (n: number) => (n === 1 ? "1 notification" : `${n} notifications`);

/** Menu typeahead would eat the letters typed into the search boxes. */
const keepKeys = (e: KeyboardEvent) => {
  if (e.key !== "Escape" && e.key !== "ArrowDown" && e.key !== "ArrowUp") e.stopPropagation();
};

function SearchBox({
  value,
  onChange,
  placeholder,
  hint,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center gap-2 border-b px-2 pb-1.5">
      <input
        // biome-ignore lint/a11y/noAutofocus: the menu opens to search, like Linear's.
        autoFocus
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={keepKeys}
        className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
      />
      {hint && <Kbd>{hint}</Kbd>}
    </div>
  );
}

function OptionItem({
  facet,
  option,
  count,
  filters,
  onChange,
  prefix,
}: {
  facet: InboxFacet;
  option: FacetOption;
  count: number;
  filters: InboxFilters;
  onChange: (f: InboxFilters) => void;
  prefix?: string;
}) {
  const selected = filters[facet] ?? [];
  const checked = option.values
    ? option.values.length > 0 && option.values.every((v) => selected.includes(v))
    : selected.includes(option.value);
  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onSelect={(e) => e.preventDefault()}
      onCheckedChange={() => {
        if (!option.values) return onChange(toggleFilter(filters, facet, option.value));
        const group = option.values;
        const rest = selected.filter((v) => !group.includes(v));
        onChange(setFacet(filters, facet, checked ? rest : [...rest, ...group]));
      }}
      className="gap-2 text-[13px]"
    >
      {option.icon && (
        <span className="flex size-4 items-center justify-center">{option.icon}</span>
      )}
      <span className="min-w-0 truncate">
        {prefix && <span className="text-muted-foreground">{prefix} › </span>}
        {option.label}
      </span>
      {count > 0 && (
        <span className="ml-auto shrink-0 pl-3 text-[12px] text-muted-foreground">
          {countLabel(count)}
        </span>
      )}
    </DropdownMenuCheckboxItem>
  );
}

function optionCount(option: FacetOption, counts: Map<string, number>) {
  return option.values
    ? option.values.reduce((sum, v) => sum + (counts.get(v) ?? 0), 0)
    : (counts.get(option.value) ?? 0);
}

function FacetSub({
  facet,
  options,
  counts,
  filters,
  onChange,
}: {
  facet: InboxFacet;
  options: FacetOption[];
  counts: Map<string, number>;
  filters: InboxFilters;
  onChange: (f: InboxFilters) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  return (
    <DropdownMenuSub onOpenChange={(open) => !open && setQuery("")}>
      <DropdownMenuSubTrigger className="gap-2 text-[13px] [&>svg:not(:last-child)]:size-4">
        {FACET_ICONS[facet]}
        {FACET_LABELS[facet]}
        {(filters[facet]?.length ?? 0) > 0 && (
          <span className="ml-auto rounded bg-accent px-1 text-[11px] text-muted-foreground">
            {filters[facet]?.length}
          </span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-96 w-64 overflow-y-auto pt-1.5">
        <SearchBox value={query} onChange={setQuery} placeholder="Filter…" />
        {shown.length === 0 && (
          <p className="px-2 py-3 text-center text-[13px] text-muted-foreground">No results</p>
        )}
        {shown.map((o) => (
          <div key={o.value}>
            {o.heading && !q && (
              <DropdownMenuLabel className="pt-2 text-[12px] font-normal text-muted-foreground">
                {o.heading}
              </DropdownMenuLabel>
            )}
            <OptionItem
              facet={facet}
              option={o}
              count={optionCount(o, counts)}
              filters={filters}
              onChange={onChange}
            />
            {o.values && !q && <DropdownMenuSeparator />}
          </div>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function InboxFilterMenu({
  open,
  onOpenChange,
  options,
  counts,
  filters,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: Record<InboxFacet, FacetOption[]>;
  counts: Record<InboxFacet, Map<string, number>>;
  filters: InboxFilters;
  onChange: (f: InboxFilters) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const active = INBOX_FACETS.some((f) => (filters[f]?.length ?? 0) > 0);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setQuery("");
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn("size-7 text-muted-foreground", active && "text-foreground")}
          aria-label="Filter"
          title="Filter (F)"
        >
          <ListFilter className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 pt-1.5">
        <SearchBox value={query} onChange={setQuery} placeholder="Add Filter…" hint="F" />
        {q ? (
          <div className="max-h-96 overflow-y-auto">
            {INBOX_FACETS.flatMap((facet) =>
              options[facet]
                .filter((o) => !o.values && o.label.toLowerCase().includes(q))
                .map((o) => (
                  <OptionItem
                    key={`${facet}:${o.value}`}
                    facet={facet}
                    option={o}
                    prefix={FACET_LABELS[facet]}
                    count={optionCount(o, counts[facet])}
                    filters={filters}
                    onChange={onChange}
                  />
                )),
            )}
          </div>
        ) : (
          INBOX_FACETS.map((facet) => (
            <FacetSub
              key={facet}
              facet={facet}
              options={options[facet]}
              counts={counts[facet]}
              filters={filters}
              onChange={onChange}
            />
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
