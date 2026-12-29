/**
 * The inbox filter menu: one submenu per facet (type, from, team, …), each option with how many
 * rows it would show. Typing in "Add Filter…" searches every facet's options at once. F opens it.
 * On narrow screens a side submenu would open off-screen, so facets drill in within the menu.
 */
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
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
  ChevronLeft,
  ChevronRight,
  Circle,
  FileText,
  ListFilter,
  SquareUser,
  Target,
  UserRound,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState, useSyncExternalStore } from "react";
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

const WIDE = "(min-width: 640px)";
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
/** Room for a side submenu (sm and up). */
function useWide() {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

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

function NoResults() {
  return <p className="px-2 py-3 text-center text-[13px] text-muted-foreground">No results</p>;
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
        <span className="flex size-4 shrink-0 items-center justify-center">{option.icon}</span>
      )}
      {prefix ? (
        // In search results the facet name gives way first: the value is what was searched for.
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <span className="min-w-0 shrink truncate text-muted-foreground">{prefix} ›</span>
          <span className="max-w-[70%] shrink-0 truncate">{option.label}</span>
        </span>
      ) : (
        <span className="min-w-0 truncate">{option.label}</span>
      )}
      {count > 0 && (
        <span className="ml-auto shrink-0 pl-3 text-[12px] text-muted-foreground tabular-nums">
          {prefix ? count : countLabel(count)}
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

type FacetProps = {
  facet: InboxFacet;
  options: FacetOption[];
  counts: Map<string, number>;
  filters: InboxFilters;
  onChange: (f: InboxFilters) => void;
};

/** A facet's search box and options: the side submenu's body, or the drilled-in view. */
function FacetOptions({ facet, options, counts, filters, onChange }: FacetProps) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  return (
    <>
      <SearchBox value={query} onChange={setQuery} placeholder="Filter…" />
      {shown.length === 0 && <NoResults />}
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
    </>
  );
}

function FacetLabel({ facet, filters }: { facet: InboxFacet; filters: InboxFilters }) {
  const n = filters[facet]?.length ?? 0;
  return (
    <>
      {FACET_ICONS[facet]}
      {FACET_LABELS[facet]}
      {n > 0 && (
        <span className="ml-auto rounded bg-accent px-1 text-[11px] text-muted-foreground">
          {n}
        </span>
      )}
    </>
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
  const wide = useWide();
  const [query, setQuery] = useState("");
  const [drill, setDrill] = useState<InboxFacet | null>(null);
  const q = query.trim().toLowerCase();
  const active = INBOX_FACETS.reduce((n, f) => n + (filters[f]?.length ?? 0), 0);
  const results = q
    ? INBOX_FACETS.flatMap((facet) =>
        options[facet]
          .filter((o) => !o.values && o.label.toLowerCase().includes(q))
          .map((o) => ({ facet, option: o })),
      )
    : [];

  let body: ReactNode;
  if (drill) {
    body = (
      <>
        <DropdownMenuItem
          className="gap-2 text-[13px] text-muted-foreground"
          onSelect={(e) => {
            e.preventDefault();
            setDrill(null);
          }}
        >
          <ChevronLeft aria-hidden="true" /> {FACET_LABELS[drill]}
        </DropdownMenuItem>
        <FacetOptions
          facet={drill}
          options={options[drill]}
          counts={counts[drill]}
          filters={filters}
          onChange={onChange}
        />
      </>
    );
  } else if (q) {
    body = (
      <>
        <SearchBox value={query} onChange={setQuery} placeholder="Add Filter…" hint="F" />
        <div className="max-h-96 overflow-y-auto">
          {results.length === 0 && <NoResults />}
          {results.map(({ facet, option }) => (
            <OptionItem
              key={`${facet}:${option.value}`}
              facet={facet}
              option={option}
              prefix={FACET_LABELS[facet]}
              count={optionCount(option, counts[facet])}
              filters={filters}
              onChange={onChange}
            />
          ))}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <SearchBox value={query} onChange={setQuery} placeholder="Add Filter…" hint="F" />
        {INBOX_FACETS.map((facet) =>
          wide ? (
            <DropdownMenuSub key={facet}>
              <DropdownMenuSubTrigger className="gap-2 text-[13px] [&>svg:not(:last-child)]:size-4">
                <FacetLabel facet={facet} filters={filters} />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                collisionPadding={8}
                className="max-h-96 w-64 overflow-y-auto pt-1.5"
              >
                <FacetOptions
                  facet={facet}
                  options={options[facet]}
                  counts={counts[facet]}
                  filters={filters}
                  onChange={onChange}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem
              key={facet}
              className="gap-2 text-[13px] [&>svg]:size-4"
              onSelect={(e) => {
                e.preventDefault();
                setDrill(facet);
              }}
            >
              <FacetLabel facet={facet} filters={filters} />
              <ChevronRight
                className={cn("text-muted-foreground", !filters[facet]?.length && "ml-auto")}
                aria-hidden="true"
              />
            </DropdownMenuItem>
          ),
        )}
      </>
    );
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setQuery("");
          setDrill(null);
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(
            "relative size-7 text-muted-foreground",
            active > 0 && "bg-accent text-foreground",
          )}
          aria-label={active > 0 ? `Filter (${active} active)` : "Filter"}
          title="Filter (F)"
        >
          <ListFilter className="size-4" aria-hidden="true" />
          {active > 0 && (
            <span
              className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[9px] font-medium text-primary-foreground"
              aria-hidden="true"
            >
              {active}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className={cn(
          "max-h-[70dvh] max-w-[calc(100vw-1rem)] overflow-y-auto pt-1.5",
          q ? "w-80" : "w-72",
        )}
      >
        {body}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
