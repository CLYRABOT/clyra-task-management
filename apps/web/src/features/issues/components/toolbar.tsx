import {
  PRIORITIES,
  type Priority,
  type SyncedLabel,
  type SyncedUser,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { ToggleGroup, ToggleGroupItem } from "@clyra/ui/components/toggle-group";
import { cn } from "@clyra/ui/lib/utils";
import {
  CircleDot,
  Columns3,
  ListFilter,
  Plus,
  Rows3,
  Settings2,
  SignalHigh,
  Tag,
  UserRound,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import {
  filterCount,
  type IssueFilters,
  type IssueLayout,
  ORDERINGS,
  type Ordering,
  orderedStates,
} from "../lib/view.ts";
import {
  clearFilters,
  DISPLAY_PROPERTIES,
  type DisplayProperty,
  openCreateIssue,
  setIssuesUi,
  toggleFilter,
  useIssuesUi,
} from "../ui-store.ts";
import { StateIcon } from "./bits.tsx";

/** Second header row container: tabs on the left, actions on the right. */
export function Toolbar({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">{children}</div>
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    </div>
  );
}

/** Pill tab, rendered by the caller as a link or button (asChild-like via className). */
export const pillTabClass = (active: boolean) =>
  cn(
    "inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
    active && "bg-accent text-foreground shadow-[inset_0_0_0_1px_var(--border)]",
  );

export function LayoutSwitch({
  value,
  onChange,
}: {
  value: IssueLayout;
  onChange: (layout: IssueLayout) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as IssueLayout)}
      aria-label="Layout"
      className="rounded-md bg-muted p-0.5"
    >
      <ToggleGroupItem
        value="list"
        aria-label="List"
        className="h-6 gap-1.5 rounded-[5px]! px-2 text-[12px] text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs"
      >
        <Rows3 className="size-3.5" aria-hidden="true" />
        <span className="hidden lg:inline">List</span>
      </ToggleGroupItem>
      <ToggleGroupItem
        value="board"
        aria-label="Board"
        className="h-6 gap-1.5 rounded-[5px]! px-2 text-[12px] text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs"
      >
        <Columns3 className="size-3.5" aria-hidden="true" />
        <span className="hidden lg:inline">Board</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export function FilterMenu({
  states,
  users,
  labels,
}: {
  states: SyncedWorkflowState[];
  users: SyncedUser[];
  labels: SyncedLabel[];
}) {
  const filters = useIssuesUi((s) => s.filters);
  const count = filterCount(filters);
  const check = <K extends keyof IssueFilters>(key: K, value: IssueFilters[K][number]) =>
    (filters[key] as IssueFilters[K][number][]).includes(value);
  const keepOpen = (e: Event) => e.preventDefault();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "h-7 gap-1.5 px-2 text-[13px] text-muted-foreground",
            count > 0 && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
          )}
        >
          <ListFilter className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Filter</span>
          {count > 0 && <span className="tabular-nums">{count}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2 text-[13px]">
            <CircleDot className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Status
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-48">
            {orderedStates(states).map((s) => (
              <DropdownMenuCheckboxItem
                key={s.id}
                checked={check("stateIds", s.id)}
                onCheckedChange={() => toggleFilter("stateIds", s.id)}
                onSelect={keepOpen}
                className="gap-2 text-[13px]"
              >
                <StateIcon state={s} states={states} />
                {s.name}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2 text-[13px]">
            <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Assignee
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52">
            <DropdownMenuCheckboxItem
              checked={check("assigneeIds", "none")}
              onCheckedChange={() => toggleFilter("assigneeIds", "none")}
              onSelect={keepOpen}
              className="text-[13px]"
            >
              No assignee
            </DropdownMenuCheckboxItem>
            {users.map((u) => (
              <DropdownMenuCheckboxItem
                key={u.id}
                checked={check("assigneeIds", u.id)}
                onCheckedChange={() => toggleFilter("assigneeIds", u.id)}
                onSelect={keepOpen}
                className="gap-2 text-[13px]"
              >
                <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />
                {u.name}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2 text-[13px]">
            <SignalHigh className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Priority
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {PRIORITIES.map((p) => (
              <DropdownMenuCheckboxItem
                key={p.value}
                checked={check("priorities", p.value)}
                onCheckedChange={() => toggleFilter("priorities", p.value)}
                onSelect={keepOpen}
                className="gap-2 text-[13px]"
              >
                <PriorityIcon level={p.value as Priority} className="text-muted-foreground" />
                {p.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2 text-[13px]">
            <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Label
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {labels.map((l) => (
              <DropdownMenuCheckboxItem
                key={l.id}
                checked={check("labelIds", l.id)}
                onCheckedChange={() => toggleFilter("labelIds", l.id)}
                onSelect={keepOpen}
                className="gap-2 text-[13px]"
              >
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
                {l.name}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {count > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={clearFilters}
              className="gap-2 text-[13px] text-muted-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
              Clear filters
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DisplayMenu({
  showEmptyGroupsOption,
  showSubTeamsOption,
}: {
  showEmptyGroupsOption?: boolean;
  /** The team has sub-teams, so offer "Show sub-team issues" (T22). */
  showSubTeamsOption?: boolean;
}) {
  const showSubTeams = useIssuesUi((s) => s.showSubTeamIssues);
  const ordering = useIssuesUi((s) => s.ordering);
  const properties = useIssuesUi((s) => s.properties);
  const showEmpty = useIssuesUi((s) => s.showEmptyGroups);
  const toggleProperty = (p: DisplayProperty) =>
    setIssuesUi({
      properties: properties.includes(p) ? properties.filter((x) => x !== p) : [...properties, p],
    });
  const keepOpen = (e: Event) => e.preventDefault();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-[13px] text-muted-foreground"
        >
          <Settings2 className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Display</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Ordering
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={ordering}
          onValueChange={(v) => setIssuesUi({ ordering: v as Ordering })}
        >
          {ORDERINGS.map((o) => (
            <DropdownMenuRadioItem
              key={o.value}
              value={o.value}
              onSelect={keepOpen}
              className="text-[13px]"
            >
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Properties
        </DropdownMenuLabel>
        {DISPLAY_PROPERTIES.map((p) => (
          <DropdownMenuCheckboxItem
            key={p.value}
            checked={properties.includes(p.value)}
            onCheckedChange={() => toggleProperty(p.value)}
            onSelect={keepOpen}
            className="text-[13px]"
          >
            {p.label}
          </DropdownMenuCheckboxItem>
        ))}
        {showEmptyGroupsOption && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={showEmpty}
              onCheckedChange={(v) => setIssuesUi({ showEmptyGroups: v })}
              onSelect={keepOpen}
              className="text-[13px]"
            >
              Show empty groups
            </DropdownMenuCheckboxItem>
          </>
        )}
        {showSubTeamsOption && (
          <>
            {!showEmptyGroupsOption && <DropdownMenuSeparator />}
            <DropdownMenuCheckboxItem
              checked={showSubTeams}
              onCheckedChange={(v) => setIssuesUi({ showSubTeamIssues: v })}
              onSelect={keepOpen}
              className="text-[13px]"
            >
              Show sub-team issues
            </DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NewIssueButton({ teamId }: { teamId?: string }) {
  return (
    <Button
      size="sm"
      className="h-7 gap-1.5 px-2 text-[13px] sm:px-2.5"
      aria-label="New issue"
      onClick={() => openCreateIssue(teamId ? { teamId } : {})}
    >
      <Plus className="size-4 sm:hidden" aria-hidden="true" />
      <span className="hidden sm:inline">New issue</span>
      <Kbd className="hidden h-4 min-w-4 bg-primary-foreground/20 px-1 text-[10px] text-primary-foreground sm:inline-flex">
        C
      </Kbd>
    </Button>
  );
}

/** Active filters as removable chips under the toolbar. */
export function ActiveFilters({
  states,
  users,
  labels,
}: {
  states: SyncedWorkflowState[];
  users: SyncedUser[];
  labels: SyncedLabel[];
}) {
  const filters = useIssuesUi((s) => s.filters);
  if (filterCount(filters) === 0) return null;
  const chips: { key: string; label: string; onRemove: () => void }[] = [
    ...filters.stateIds.map((id) => ({
      key: `s${id}`,
      label: `Status: ${states.find((s) => s.id === id)?.name ?? "?"}`,
      onRemove: () => toggleFilter("stateIds", id),
    })),
    ...filters.assigneeIds.map((id) => ({
      key: `a${id}`,
      label: `Assignee: ${id === "none" ? "None" : (users.find((u) => u.id === id)?.name ?? "?")}`,
      onRemove: () => toggleFilter("assigneeIds", id),
    })),
    ...filters.priorities.map((p) => ({
      key: `p${p}`,
      label: `Priority: ${PRIORITIES[p]?.label ?? "?"}`,
      onRemove: () => toggleFilter("priorities", p),
    })),
    ...filters.labelIds.map((id) => ({
      key: `l${id}`,
      label: `Label: ${labels.find((l) => l.id === id)?.name ?? "?"}`,
      onRemove: () => toggleFilter("labelIds", id),
    })),
  ];
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2 md:px-4">
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex h-6 items-center gap-1 rounded-md border bg-background pr-0.5 pl-2 text-[12px]"
        >
          {c.label}
          <button
            type="button"
            aria-label={`Remove filter ${c.label}`}
            onClick={c.onRemove}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      <Button
        variant="ghost"
        size="xs"
        className="text-[12px] text-muted-foreground"
        onClick={clearFilters}
      >
        Clear all
      </Button>
    </div>
  );
}
