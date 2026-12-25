/**
 * "Add filter": a searchable menu that drills into a field. Set fields toggle values and stay
 * open; dates offer presets and a custom day; Title & summary searches text. Searching at the
 * top level also finds values directly ("Owner: Current user"). F opens it from the list.
 */
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@clyra/ui/components/command";
import { Kbd } from "@clyra/ui/components/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { RowPreview } from "@clyra/ui/composition/picker";
import { cn } from "@clyra/ui/lib/utils";
import { Check, ChevronRight, ListTree } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import type { InitiativeLookups } from "../../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../../model/facts.ts";
import {
  DATE_FIELDS,
  type DateField,
  type FilterGroup,
  type SetField,
  selectedValues,
  toggleSetValue,
} from "../../../model/filters.ts";
import { updateFilter } from "../../../store/view-store.ts";
import { DateFilterPage } from "./dates-submenu.tsx";
import {
  DATE_FIELD_META,
  DATES_ICON,
  MENU_SET_FIELDS,
  plural,
  SET_FIELD_META,
  TEXT_ICON,
  TEXT_LABEL,
  valueCount,
  valueOptions,
} from "./field-options.tsx";
import { TextFilterPage } from "./text-submenu.tsx";

type Page =
  | { kind: "root" }
  | { kind: "set"; field: SetField }
  | { kind: "dates" }
  | { kind: "date"; field: DateField }
  | { kind: "text" };

const ROOT: Page = { kind: "root" };

export function FilterMenu({
  workspaceId,
  filter,
  tabFacts,
  lookups,
  onAdvanced,
  shortcut = false,
  align = "end",
  children,
}: {
  workspaceId: string;
  filter: FilterGroup;
  tabFacts: readonly InitiativeFacts[];
  lookups: InitiativeLookups;
  onAdvanced: () => void;
  /** Open with F (only one menu on the page should take the shortcut). */
  shortcut?: boolean;
  align?: "start" | "end";
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>(ROOT);
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ctx = { viewerId: lookups.viewerId, now: new Date() };

  const go = (next: Page) => {
    setPage(next);
    setSearch("");
    // Picking a page with the mouse leaves focus on the list; typing should go to the search.
    requestAnimationFrame(() => input.current?.focus());
  };
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) go(ROOT);
  };

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "f" && e.key !== "F") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  const back = (e: KeyboardEvent) => {
    if (e.key !== "Backspace" || search !== "" || page.kind === "root") return;
    e.preventDefault();
    go(page.kind === "date" ? { kind: "dates" } : ROOT);
  };

  const toggle = (field: SetField, value: string) =>
    updateFilter(workspaceId, (f) => toggleSetValue(f, field, value));

  const placeholder =
    page.kind === "set"
      ? `${SET_FIELD_META[page.field].label}…`
      : page.kind === "date"
        ? `${DATE_FIELD_META[page.field].label}…`
        : page.kind === "dates"
          ? "Dates…"
          : page.kind === "text"
            ? "Search title and summary…"
            : "Add filter…";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-64 p-0">
        <Command shouldFilter={page.kind !== "text"} onKeyDown={back}>
          <div className="relative">
            <CommandInput
              ref={input}
              value={search}
              onValueChange={setSearch}
              placeholder={placeholder}
              aria-label={placeholder.replace("…", "")}
              className="h-9 pr-8 text-[13px]"
            />
            {page.kind === "root" && (
              <Kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">
                F
              </Kbd>
            )}
          </div>
          <CommandList className="max-h-[min(28rem,calc(var(--radix-popover-content-available-height)-3rem))]">
            {page.kind !== "text" && (
              <CommandEmpty className="py-4 text-center text-[13px] text-muted-foreground">
                No results
              </CommandEmpty>
            )}

            {page.kind === "root" && (
              <>
                <CommandGroup>
                  <CommandItem
                    value="Advanced filter"
                    onSelect={() => {
                      onOpenChange(false);
                      onAdvanced();
                    }}
                    className="gap-2 text-[13px]"
                  >
                    <ListTree className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    Advanced filter
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
                <CommandGroup>
                  {MENU_SET_FIELDS.map((field) => (
                    <FieldItem
                      key={field}
                      label={SET_FIELD_META[field].label}
                      icon={SET_FIELD_META[field].icon}
                      onSelect={() => go({ kind: "set", field })}
                    />
                  ))}
                  <FieldItem
                    label="Dates"
                    icon={DATES_ICON}
                    onSelect={() => go({ kind: "dates" })}
                  />
                </CommandGroup>
                <CommandSeparator />
                <CommandGroup>
                  <FieldItem
                    label={TEXT_LABEL}
                    icon={TEXT_ICON}
                    onSelect={() => go({ kind: "text" })}
                  />
                </CommandGroup>
                {search.trim() !== "" && (
                  <CommandGroup heading="Values">
                    {MENU_SET_FIELDS.flatMap((field) => {
                      const picked = selectedValues(filter, field);
                      return valueOptions(field, lookups).map((o) => (
                        <CommandItem
                          key={`${field}:${o.value}`}
                          value={`${SET_FIELD_META[field].label} ${o.label}`}
                          onSelect={() => toggle(field, o.value)}
                          className="gap-2 text-[13px]"
                        >
                          {o.icon}
                          <span className="truncate">
                            <span className="text-muted-foreground">
                              {SET_FIELD_META[field].label}:
                            </span>{" "}
                            {o.label}
                          </span>
                          {picked.includes(o.value) && (
                            <Check className="ml-auto size-3.5" aria-hidden="true" />
                          )}
                        </CommandItem>
                      ));
                    })}
                  </CommandGroup>
                )}
              </>
            )}

            {page.kind === "set" && (
              <CommandGroup>
                {valueOptions(page.field, lookups).map((o) => {
                  const checked = selectedValues(filter, page.field).includes(o.value);
                  const count = valueCount(tabFacts, page.field, o.value, ctx);
                  const value = `${o.label} ${o.value}`;
                  const row = (
                    <CommandItem
                      key={o.value}
                      value={value}
                      onSelect={() => toggle(page.field, o.value)}
                      aria-checked={checked}
                      className="group gap-2 text-[13px]"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border opacity-0 group-data-[selected=true]:opacity-100",
                          checked && "border-primary bg-primary opacity-100",
                        )}
                      >
                        {checked && <Check className="size-2.5 text-primary-foreground" />}
                      </span>
                      {o.icon}
                      <span className="truncate">{o.label}</span>
                      {count > 0 && (
                        <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
                          {plural(count, "initiative")}
                        </span>
                      )}
                    </CommandItem>
                  );
                  return o.preview ? (
                    <RowPreview
                      key={o.value}
                      value={value}
                      preview={o.preview}
                      className="p-0"
                      onEscape={() => onOpenChange(false)}
                    >
                      {row}
                    </RowPreview>
                  ) : (
                    row
                  );
                })}
              </CommandGroup>
            )}

            {page.kind === "dates" && (
              <CommandGroup>
                {DATE_FIELDS.map((field) => (
                  <FieldItem
                    key={field}
                    label={DATE_FIELD_META[field].label}
                    icon={DATES_ICON}
                    onSelect={() => go({ kind: "date", field })}
                  />
                ))}
              </CommandGroup>
            )}

            {page.kind === "date" && (
              <DateFilterPage
                workspaceId={workspaceId}
                field={page.field}
                onDone={() => onOpenChange(false)}
              />
            )}

            {page.kind === "text" && (
              <TextFilterPage
                workspaceId={workspaceId}
                query={search}
                onDone={() => onOpenChange(false)}
              />
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function FieldItem({
  label,
  icon,
  onSelect,
}: {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={label} onSelect={onSelect} className="gap-2 text-[13px]">
      {icon}
      {label}
      <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
    </CommandItem>
  );
}
