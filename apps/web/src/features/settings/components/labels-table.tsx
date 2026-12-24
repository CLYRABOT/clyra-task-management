import { Button } from "@clyra/ui/components/button";
import { COLOR_SWATCHES, ColorPicker } from "@clyra/ui/components/color-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Label } from "@clyra/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import {
  ArrowDown,
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  ArrowUp,
  Check,
  ChevronRight,
  Ellipsis,
  ListFilter,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Fragment, type KeyboardEvent, useMemo, useRef, useState } from "react";

export type LabelRow = {
  id: string;
  name: string;
  color: string;
  description: string | null;
  createdAt: string;
  /** Issue labels: the team it belongs to, null for workspace labels. */
  teamId?: string | null;
  parentId?: string | null;
  isGroup?: boolean;
};

export type LabelUsageView = { count: number; lastAppliedAt: string | null };

type SortKey = "name" | "description" | "usedIn" | "count" | "lastApplied" | "created";
type Patch = {
  name?: string;
  color?: string;
  description?: string | null;
  parentId?: string | null;
};

const SORT_LABELS: Record<SortKey, string> = {
  name: "Name",
  description: "Description",
  usedIn: "Used in",
  count: "Usage",
  lastApplied: "Last applied",
  created: "Created",
};

const thisYear = new Date().getFullYear();
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
/** "Dec 17" this year, "Dec 17, 2025" before; empty when there's no date. */
const fmt = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.getFullYear() === thisYear ? short.format(d) : long.format(d);
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export type Creating = { isGroup: boolean } | null;

type Props = {
  /** What a label is counted on: "Issues" or "Projects". */
  countLabel: string;
  labels: LabelRow[];
  usage: Map<string, LabelUsageView>;
  /** Teams for "Used in", grouping and the team filter; leave out for project labels. */
  teams?: { id: string; name: string }[];
  /** Groups are an issue-label feature. */
  groups?: boolean;
  /** The new-label row, opened by the page's "New label"/"New group" buttons. */
  creating: Creating;
  onCreatingChange: (c: Creating) => void;
  canEdit: (label: LabelRow | null) => boolean;
  canDelete: (label: LabelRow) => boolean;
  onCreate: (input: {
    name: string;
    color: string;
    isGroup: boolean;
    description: string | null;
  }) => Promise<unknown>;
  onUpdate: (id: string, patch: Patch) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
};

/** A cell that reads as text and turns into an input on click; Enter or blur saves, Esc cancels. */
function InlineText({
  label,
  value,
  placeholder,
  editable,
  strong,
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  editable: boolean;
  strong?: boolean;
  onSave: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  if (!editable)
    return <span className={cn("block truncate", strong && "font-medium")}>{value}</span>;
  if (editing)
    return (
      <input
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        // biome-ignore lint/a11y/noAutofocus: opened by a click on this very cell
        autoFocus
        className="-mx-2 h-8 w-full max-w-64 rounded-md border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (draft.trim() !== value) onSave(draft.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setDraft(value);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button
      type="button"
      aria-label={`Edit ${label.toLowerCase()}: ${value || "empty"}`}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      className={cn(
        "-mx-2 block h-8 w-full max-w-64 truncate rounded-md border border-transparent px-2 text-left outline-none group-hover/row:border-border focus-visible:ring-2 focus-visible:ring-ring/50",
        strong && "font-medium text-foreground",
        !value && "text-transparent group-hover/row:text-muted-foreground/60",
      )}
    >
      {value || placeholder}
    </button>
  );
}

/** The row "New label" adds at the top: colour, name and description; Enter creates. */
function NewLabelRow({
  isGroup,
  initialColor,
  withUsedIn,
  onDone,
  onCreate,
}: {
  isGroup: boolean;
  initialColor: string;
  withUsedIn: boolean;
  onDone: () => void;
  onCreate: Props["onCreate"];
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(initialColor);
  const submit = () => {
    if (!name.trim()) return onDone();
    onCreate({ name: name.trim(), color, isGroup, description: description.trim() || null })
      .then(onDone)
      .catch((e) => toast.error(errorText(e)));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onDone();
    }
  };
  return (
    <tr className="h-11 bg-subtle/70">
      <td className="rounded-l-lg" />
      <td className="pr-3">
        <div className="flex items-center gap-1.5">
          <ColorPicker value={color} onChange={setColor} label="Label colour" />
          <input
            aria-label={isGroup ? "New group name" : "New label name"}
            placeholder={isGroup ? "Group name" : "Label name"}
            value={name}
            // biome-ignore lint/a11y/noAutofocus: the row opens to be typed into
            autoFocus
            className="ml-2 h-8 w-full max-w-64 rounded-md border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={keys}
          />
        </div>
      </td>
      <td className="hidden pr-3 pl-2 sm:table-cell">
        <input
          aria-label="New label description"
          placeholder="Add label description…"
          value={description}
          className="h-8 w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={keys}
        />
      </td>
      {withUsedIn && <td className={"hidden md:table-cell"} />}
      <td />
      <td className={"hidden md:table-cell"} />
      <td className={"hidden md:table-cell"} />
      <td className="rounded-r-lg pr-2 text-right">
        <Button size="icon-xs" variant="ghost" aria-label="Save label" onClick={submit}>
          <Check aria-hidden="true" />
        </Button>
      </td>
    </tr>
  );
}

function RowMenu({
  label,
  editable,
  deletable,
  groupRows,
  showGroups,
  onSave,
  onDelete,
}: {
  label: LabelRow;
  editable: boolean;
  deletable: boolean;
  groupRows: LabelRow[];
  showGroups: boolean;
  onSave: (patch: Patch) => void;
  onDelete: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const sameScope = groupRows.filter((g) => (g.teamId ?? null) === (label.teamId ?? null));
  const canMove = editable && showGroups && !label.isGroup;
  if (!canMove && !deletable) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-xs"
          aria-label={`Actions for ${label.name}`}
          className="text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-48"
        // Radix refocuses the trigger with scrolling, which shifts the scrollable table sideways.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        {canMove && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to group</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {sameScope.map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => onSave({ parentId: g.id })}>
                  {g.name}
                  {label.parentId === g.id && (
                    <Check className="ml-auto size-3.5" aria-hidden="true" />
                  )}
                </DropdownMenuItem>
              ))}
              {sameScope.length === 0 && (
                <DropdownMenuItem disabled>No groups yet</DropdownMenuItem>
              )}
              {label.parentId && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onSave({ parentId: null })}>
                    Remove from group
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {deletable && (
          <>
            {canMove && <DropdownMenuSeparator />}
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              Delete…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/**
 * The labels pages' table (issue labels and project labels), laid out like Linear's: a filter
 * row with filter and display options, borderless rows with inline name, colour and description
 * editing, row selection for bulk actions, and groups listed with their labels under them.
 */
export function LabelsTable({
  countLabel,
  labels,
  usage,
  teams,
  groups = false,
  creating,
  onCreatingChange,
  canEdit,
  canDelete,
  onCreate,
  onUpdate,
  onDelete,
}: Props) {
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [grouping, setGrouping] = useState<"none" | "usedIn">("none");
  const [showTeamLabels, setShowTeamLabels] = useState(true);
  const [usedInFilter, setUsedInFilter] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<LabelRow[] | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const teamName = useMemo(() => new Map((teams ?? []).map((t) => [t.id, t.name])), [teams]);
  const scopeKey = (l: LabelRow) => l.teamId ?? "workspace";
  const usedIn = (l: LabelRow) =>
    teams ? (l.teamId ? (teamName.get(l.teamId) ?? "Team") : "Workspace") : "";
  const countOf = (l: LabelRow): number =>
    l.isGroup
      ? labels
          .filter((c) => c.parentId === l.id)
          .reduce((n, c) => n + (usage.get(c.id)?.count ?? 0), 0)
      : (usage.get(l.id)?.count ?? 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: usedIn and countOf derive from labels, usage and teams
  const sections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const value = (l: LabelRow): string | number => {
      switch (sort.key) {
        case "name":
          return l.name.toLowerCase();
        case "description":
          return (l.description ?? "").toLowerCase();
        case "usedIn":
          return usedIn(l).toLowerCase();
        case "count":
          return countOf(l);
        case "lastApplied":
          return usage.get(l.id)?.lastAppliedAt ?? "";
        case "created":
          return l.createdAt;
      }
    };
    const cmp = (a: LabelRow, b: LabelRow) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    };
    const visible = labels.filter(
      (l) =>
        (showTeamLabels || !l.teamId) && (usedInFilter.size === 0 || usedInFilter.has(scopeKey(l))),
    );
    const matches = (l: LabelRow) => !q || l.name.toLowerCase().includes(q);
    const tree = (pool: LabelRow[]) => {
      const top = pool.filter((l) => !l.parentId || !pool.some((g) => g.id === l.parentId));
      const out: { label: LabelRow; depth: number }[] = [];
      for (const l of top.sort(cmp)) {
        const children = l.isGroup ? pool.filter((c) => c.parentId === l.id).sort(cmp) : [];
        const shown = matches(l) ? children : children.filter(matches);
        if (!matches(l) && shown.length === 0) continue;
        out.push({ label: l, depth: 0 });
        if (!collapsed.has(l.id) || q) for (const c of shown) out.push({ label: c, depth: 1 });
      }
      return out;
    };
    if (grouping === "none" || !teams) return [{ key: "all", title: null, rows: tree(visible) }];
    const keys = [...new Set(visible.map(scopeKey))].sort((a, b) =>
      a === "workspace"
        ? -1
        : b === "workspace"
          ? 1
          : (teamName.get(a) ?? "").localeCompare(teamName.get(b) ?? ""),
    );
    return keys
      .map((k) => ({
        key: k,
        title: k === "workspace" ? "Workspace" : (teamName.get(k) ?? "Team"),
        rows: tree(visible.filter((l) => scopeKey(l) === k)),
      }))
      .filter((s) => s.rows.length);
  }, [labels, filter, sort, usage, collapsed, grouping, showTeamLabels, usedInFilter, teamName]);

  const groupRows = labels.filter((l) => l.isGroup);
  const allRows = sections.flatMap((s) => s.rows.map((r) => r.label));
  const selectable = allRows.filter((l) => canDelete(l) || canEdit(l));
  const chosen = labels.filter((l) => selected.has(l.id));
  const colsAfterName = teams ? 5 : 4;
  const newColor = COLOR_SWATCHES[labels.length % COLOR_SWATCHES.length] ?? COLOR_SWATCHES[0];

  const save = (id: string, patch: Patch) => {
    onUpdate(id, patch).catch((e) => toast.error(errorText(e)));
  };
  const onSort = (k: SortKey) =>
    setSort((s) => (s.key === k ? { key: k, dir: s.dir === 1 ? -1 : 1 } : { key: k, dir: 1 }));

  const header = (k: SortKey, label: string, className?: string) => {
    const active = sort.key === k;
    const Icon = sort.dir === 1 ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={cn("py-2 pr-3 text-left font-normal", className)}
      >
        <button
          type="button"
          onClick={() => onSort(k)}
          className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {label}
          {active && <Icon className="size-3" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  return (
    <div className="-mx-3 flex flex-col">
      <div className={cn("flex h-10 items-center gap-2 px-3 mb-1", chosen.length > 0 && "hidden")}>
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          aria-label="Filter labels by name"
          placeholder="Filter by name…"
          value={filter}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          onChange={(e) => setFilter(e.target.value)}
        />
        {teams && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Filter"
                className={cn(
                  "rounded-full border text-muted-foreground",
                  usedInFilter.size > 0 && "border-primary text-primary",
                )}
              >
                <ListFilter className="size-4" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-2">
              <p className="px-2 pb-1 text-[12px] text-muted-foreground">Used in</p>
              {[{ id: "workspace", name: "Workspace" }, ...teams].map((t) => {
                const on = usedInFilter.has(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent"
                    onClick={() => setUsedInFilter((s) => toggle(s, t.id))}
                  >
                    <span className="flex-1 truncate">{t.name}</span>
                    {on && <Check className="size-3.5" aria-hidden="true" />}
                  </button>
                );
              })}
              {usedInFilter.size > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="mt-1 w-full"
                  onClick={() => setUsedInFilter(new Set())}
                >
                  Clear filter
                </Button>
              )}
            </PopoverContent>
          </Popover>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Display options"
              className="rounded-full border text-muted-foreground"
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-80 flex-col gap-3 p-3 text-[13px]">
            {teams && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Grouping</span>
                <Select value={grouping} onValueChange={(v) => setGrouping(v as typeof grouping)}>
                  <SelectTrigger aria-label="Grouping" size="sm" className="w-40 text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No grouping</SelectItem>
                    <SelectItem value="usedIn">Used in</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Ordering</span>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={sort.dir === 1 ? "Ascending" : "Descending"}
                  onClick={() => setSort((s) => ({ ...s, dir: s.dir === 1 ? -1 : 1 }))}
                >
                  {sort.dir === 1 ? (
                    <ArrowDownNarrowWide className="size-4" aria-hidden="true" />
                  ) : (
                    <ArrowDownWideNarrow className="size-4" aria-hidden="true" />
                  )}
                </Button>
                <Select
                  value={sort.key}
                  onValueChange={(v) => setSort((s) => ({ ...s, key: v as SortKey }))}
                >
                  <SelectTrigger aria-label="Ordering" size="sm" className="w-40 text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SORT_LABELS) as SortKey[])
                      .filter((k) => teams || k !== "usedIn")
                      .map((k) => (
                        <SelectItem key={k} value={k}>
                          {k === "count" ? countLabel : SORT_LABELS[k]}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {teams && (
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="labels-show-team" className="font-normal text-muted-foreground">
                  Show team labels
                </Label>
                <Switch
                  id="labels-show-team"
                  checked={showTeamLabels}
                  onCheckedChange={setShowTeamLabels}
                />
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>

      {chosen.length > 0 && (
        <div className="mx-3 mb-1 flex h-10 items-center gap-2 rounded-lg bg-subtle px-3 text-[13px]">
          <span className="font-medium">{chosen.length} selected</span>
          {groups && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="xs">
                  Move to group
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {groupRows.map((g) => (
                  <DropdownMenuItem
                    key={g.id}
                    onSelect={() => {
                      for (const l of chosen)
                        if (!l.isGroup && (l.teamId ?? null) === (g.teamId ?? null))
                          save(l.id, { parentId: g.id });
                      setSelected(new Set());
                    }}
                  >
                    {g.name}
                  </DropdownMenuItem>
                ))}
                {groupRows.length === 0 && (
                  <DropdownMenuItem disabled>No groups yet</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {chosen.every(canDelete) && (
            <Button variant="outline" size="xs" onClick={() => setConfirm(chosen)}>
              Delete…
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            onClick={() => setSelected(new Set())}
          >
            Clear
          </Button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead className="text-[12px] text-muted-foreground">
            <tr>
              <th scope="col" className="w-10 py-2 pr-2 pl-3 align-middle">
                {selectable.length > 0 && (
                  <input
                    type="checkbox"
                    aria-label="Select all labels"
                    className={cn(
                      "block size-3.5 accent-primary",
                      selected.size === 0 &&
                        "opacity-0 hover:opacity-100 focus-visible:opacity-100",
                    )}
                    checked={selected.size > 0 && selected.size === selectable.length}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? new Set(selectable.map((l) => l.id)) : new Set(),
                      )
                    }
                  />
                )}
              </th>
              {header("name", "Name", "w-[30%]")}
              {header("description", "Description", "hidden sm:table-cell pl-2")}
              {teams && header("usedIn", "Used in", "hidden md:table-cell")}
              {header("count", countLabel)}
              {header("lastApplied", "Last applied", "hidden md:table-cell")}
              {header("created", "Created", "hidden md:table-cell")}
              <th scope="col" className="w-10">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {creating && (
              <NewLabelRow
                key={creating.isGroup ? "group" : "label"}
                isGroup={creating.isGroup}
                initialColor={newColor}
                withUsedIn={!!teams}
                onDone={() => onCreatingChange(null)}
                onCreate={onCreate}
              />
            )}
            {sections.map((section) => (
              <Fragment key={section.key}>
                {section.title && (
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={colsAfterName + 3}
                      className="px-3 pt-4 pb-1 text-left text-[12px] font-medium text-muted-foreground"
                    >
                      {section.title}
                    </th>
                  </tr>
                )}
                {section.rows.map(({ label: l, depth }) => {
                  const editable = canEdit(l);
                  const deletable = canDelete(l);
                  const u = usage.get(l.id);
                  const isSelected = selected.has(l.id);
                  return (
                    <tr
                      key={l.id}
                      className={cn(
                        "group/row h-11 [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg [&>td]:transition-colors hover:[&>td]:bg-subtle/60",
                        isSelected && "[&>td]:bg-subtle/70",
                        "has-[[data-state=open]]:[&>td]:bg-subtle/70",
                      )}
                    >
                      <td className="w-10 pr-2 pl-3 align-middle">
                        {(editable || deletable) && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${l.name}`}
                            checked={isSelected}
                            onChange={() => setSelected((s) => toggle(s, l.id))}
                            className={cn(
                              "block size-3.5 accent-primary",
                              !isSelected &&
                                selected.size === 0 &&
                                "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
                            )}
                          />
                        )}
                      </td>
                      <td className="pr-3">
                        <div className={cn("flex min-w-0 items-center gap-1.5", depth && "pl-6")}>
                          {l.isGroup && (
                            <button
                              type="button"
                              aria-label={`${collapsed.has(l.id) ? "Expand" : "Collapse"} ${l.name}`}
                              aria-expanded={!collapsed.has(l.id)}
                              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                              onClick={() => setCollapsed((s) => toggle(s, l.id))}
                            >
                              <ChevronRight
                                className={cn(
                                  "size-3.5 transition-transform",
                                  !collapsed.has(l.id) && "rotate-90",
                                )}
                                aria-hidden="true"
                              />
                            </button>
                          )}
                          {editable ? (
                            <ColorPicker
                              value={l.color}
                              label={`Colour of ${l.name}`}
                              onChange={(color) => save(l.id, { color })}
                            />
                          ) : (
                            <span className="flex size-6 shrink-0 items-center justify-center">
                              <span
                                aria-hidden="true"
                                className="size-2.5 rounded-full"
                                style={{ backgroundColor: l.color }}
                              />
                            </span>
                          )}
                          <div className="min-w-0 flex-1 pl-2">
                            <InlineText
                              label="Label name"
                              value={l.name}
                              editable={editable}
                              strong
                              onSave={(name) => name && save(l.id, { name })}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-72 pr-3 pl-2 text-muted-foreground sm:table-cell">
                        <InlineText
                          label="Label description"
                          value={l.description ?? ""}
                          placeholder="Add label description…"
                          editable={editable}
                          onSave={(d) => save(l.id, { description: d || null })}
                        />
                      </td>
                      {teams && (
                        <td className="hidden pr-3 text-muted-foreground md:table-cell">
                          {usedIn(l)}
                        </td>
                      )}
                      <td className="pr-3 text-muted-foreground tabular-nums">{countOf(l)}</td>
                      <td className="hidden pr-3 text-muted-foreground md:table-cell">
                        {fmt(u?.lastAppliedAt)}
                      </td>
                      <td className="hidden pr-3 text-muted-foreground md:table-cell">
                        {fmt(l.createdAt)}
                      </td>
                      <td className="pr-2 text-right">
                        <RowMenu
                          label={l}
                          editable={editable}
                          deletable={deletable}
                          groupRows={groupRows}
                          showGroups={groups}
                          onSave={(patch) => save(l.id, patch)}
                          onDelete={() => setConfirm([l])}
                        />
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            {allRows.length === 0 && !creating && (
              <tr>
                <td colSpan={colsAfterName + 3} className="py-10 text-center text-muted-foreground">
                  {filter ? `No labels match “${filter}”.` : "No labels yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm?.length === 1
                ? `Delete “${confirm[0]?.name}”?`
                : `Delete ${confirm?.length ?? 0} labels?`}
            </DialogTitle>
            <DialogDescription>
              {(() => {
                if (!confirm) return null;
                const used = confirm.reduce((n, l) => n + (l.isGroup ? 0 : countOf(l)), 0);
                const groupNote = confirm.some((l) => l.isGroup)
                  ? "Labels in a deleted group stay, without a group. "
                  : "";
                const one = confirm.length === 1;
                const useNote =
                  used > 0
                    ? `${one ? "It's" : "They're"} on ${used} ${countLabel.toLowerCase()} and ${one ? "comes" : "come"} off all of them. `
                    : one && !confirm[0]?.isGroup
                      ? "It isn't used anywhere. "
                      : "";
                return `${groupNote}${useNote}This can't be undone.`;
              })()}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const targets = confirm ?? [];
                setConfirm(null);
                setSelected(new Set());
                for (const t of targets) onDelete(t.id).catch((e) => toast.error(errorText(e)));
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
