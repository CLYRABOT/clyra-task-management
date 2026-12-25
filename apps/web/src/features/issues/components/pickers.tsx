/**
 * Property pickers: a popover with a searchable command list, used by the issue detail sidebar,
 * the create dialog pills and inline cells. The trigger is the caller's element (asChild).
 */
import {
  ESTIMATES,
  PRIORITIES,
  type Priority,
  type SyncedIssue,
  type SyncedLabel,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedTeam,
  type SyncedUser,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Picker,
  PickerContent,
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
  type Shortcut,
  usePicker,
} from "@clyra/ui/composition/picker";
import { cn } from "@clyra/ui/lib/utils";
import { Box, ChevronDown, CircleDashed, Diamond, Triangle, UserRound } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { topMatches } from "#/shared/lib/top-matches.ts";
import { pickableUsers } from "../data/hooks.ts";
import { toIsoDate } from "../lib/format.ts";
import { orderedStates } from "../lib/view.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
import {
  IssuePreview,
  LabelPreview,
  MilestonePreview,
  ProjectPreview,
  StatePreview,
  TeamPreview,
} from "./picker-previews.tsx";
import { ProjectIcon } from "./project-bits.tsx";
import { UserCard } from "./user-hover-card.tsx";

type Option = {
  value: string;
  label: string;
  icon?: ReactNode;
  keywords?: string[];
  /** Right after the label: a short code or badge. */
  suffix?: ReactNode;
  /** A digit that picks the option while the search is empty. */
  shortcut?: string;
  /** A card shown beside the row once it has been active for a moment. */
  preview?: ReactNode;
  /** Options with a group are listed under that heading, in order of first appearance. */
  group?: string;
};

export type { Option as PickerOption };

/** Digits 0–9 for the first options, as Linear numbers its menus. */
const numbered = <T,>(items: T[], from = 0) =>
  items.map((item, i) => ({ item, shortcut: i + from <= 9 ? String(i + from) : undefined }));

export function OptionPicker({
  children,
  label,
  placeholder,
  emptyText = "No results",
  shortcut,
  tooltip,
  options,
  selected,
  onSelect,
  multiple,
  align = "start",
  limit,
}: {
  children: ReactElement;
  /** The list's accessible name, and the search placeholder unless `placeholder` is given. */
  label: string;
  placeholder?: string;
  emptyText?: string;
  /** The key that opens this picker, shown in the search box and the trigger's tooltip. */
  shortcut?: Shortcut;
  /** Shown when hovering the trigger, with the shortcut (e.g. "Set priority  P"). */
  tooltip?: ReactNode;
  options: Option[];
  selected: string[];
  onSelect: (value: string) => void;
  multiple?: boolean;
  align?: "start" | "end" | "center";
  /** Show at most this many matches for the search (for lists of thousands, like issues). */
  limit?: number;
}) {
  const groups: { heading: string | undefined; options: Option[] }[] = [];
  for (const o of options) {
    const g = groups.find((x) => x.heading === o.group);
    if (g) g.options.push(o);
    else groups.push({ heading: o.group, options: [o] });
  }
  const rows = (list: Option[]) =>
    list.map((o) => (
      <PickerItem
        key={o.value}
        value={o.value}
        icon={o.icon}
        suffix={o.suffix}
        shortcut={o.shortcut}
        keywords={o.keywords}
        textValue={o.label}
        preview={o.preview}
        previewClassName="w-72 p-0"
        // The caller owns the selection (it may toggle, replace or ignore), so report the row.
        onSelect={onSelect}
      >
        {o.label}
      </PickerItem>
    ));
  const content = (
    <>
      <PickerTrigger asChild tooltip={tooltip} shortcut={tooltip ? shortcut : undefined}>
        {children}
      </PickerTrigger>
      <PickerContent label={label} align={align} className="w-64">
        <PickerSearch placeholder={placeholder ?? `${label}…`} shortcut={shortcut} />
        <PickerList>
          <PickerEmpty>{emptyText}</PickerEmpty>
          {limit ? (
            <CappedRows options={options} limit={limit} selected={selected} rows={rows} />
          ) : (
            groups.map((g) =>
              g.heading ? (
                <PickerGroup key={g.heading} heading={g.heading}>
                  {rows(g.options)}
                </PickerGroup>
              ) : (
                rows(g.options)
              ),
            )
          )}
        </PickerList>
      </PickerContent>
    </>
  );
  return multiple ? (
    <Picker multiple value={selected}>
      {content}
    </Picker>
  ) : (
    <Picker value={selected[0] ?? null}>{content}</Picker>
  );
}

/**
 * The first `limit` options that match the search, plus the selected ones, so a picker over
 * thousands of issues renders a few dozen rows. cmdk still filters and ranks what is rendered.
 */
function CappedRows({
  options,
  limit,
  selected,
  rows,
}: {
  options: Option[];
  limit: number;
  selected: string[];
  rows: (list: Option[]) => ReactNode;
}) {
  const { query } = usePicker("CappedRows");
  const { shown, total } = topMatches(
    options,
    (o) => `${o.label} ${(o.keywords ?? []).join(" ")}`,
    query,
    limit,
    (o) => selected.includes(o.value),
  );
  return (
    <>
      {rows(shown)}
      {total > shown.length && (
        <p className="px-2 py-1.5 text-[12px] text-muted-foreground">
          Showing {shown.length} of {total}. Type to narrow down.
        </p>
      )}
    </>
  );
}

/**
 * A form field that picks one option: looks like a select (the chosen option and a chevron) but
 * opens the searchable Picker, with the options' hover cards. It keeps the combobox role, so it
 * reads and is found like the select it replaces.
 */
export function SelectPicker({
  label,
  value,
  onChange,
  options,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText,
  disabled,
  className,
  id,
  "aria-labelledby": labelledBy,
}: {
  /** The field's name: the trigger's accessible name (unless labelled by) and the list's. */
  label: string;
  value: string | null;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  /** The search box's placeholder, e.g. "Search teams…". */
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-labelledby"?: string;
}) {
  const chosen = options.find((o) => o.value === value);
  return (
    <OptionPicker
      label={label}
      placeholder={searchPlaceholder}
      emptyText={emptyText}
      selected={value ? [value] : []}
      onSelect={onChange}
      options={options}
    >
      <Button
        id={id}
        variant="outline"
        role="combobox"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        disabled={disabled}
        className={cn("justify-between gap-2 px-3 font-normal text-[13px]", className)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {chosen?.icon}
          <span className={cn("truncate", !chosen && "text-muted-foreground")}>
            {chosen?.label ?? placeholder}
          </span>
          {chosen?.suffix && <span className="text-muted-foreground">{chosen.suffix}</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden="true" />
      </Button>
    </OptionPicker>
  );
}

/**
 * Opens the visible picker whose trigger announces `key` (aria-keyshortcuts). Pages may render a
 * picker twice (sidebar and narrow-screen chips) with one hidden, so the visible one wins.
 */
function openPickerByKey(key: string) {
  const triggers = document.querySelectorAll<HTMLElement>(
    `[data-slot=picker-trigger][aria-keyshortcuts="${key}"]`,
  );
  [...triggers].find((t) => t.offsetParent !== null || t.getClientRects().length > 0)?.click();
}

/** S, P, A and L open the status, priority, assignee and labels pickers of the open issue. */
export function useIssuePickerShortcuts(enabled = true) {
  useShortcut(
    { id: "issue-status", keys: "s", label: "Change status", group: "Issue" },
    () => openPickerByKey("S"),
    enabled,
  );
  useShortcut(
    { id: "issue-priority", keys: "p", label: "Set priority", group: "Issue" },
    () => openPickerByKey("P"),
    enabled,
  );
  useShortcut(
    { id: "issue-assignee", keys: "a", label: "Assign to", group: "Issue" },
    () => openPickerByKey("A"),
    enabled,
  );
  useShortcut(
    { id: "issue-labels", keys: "l", label: "Add labels", group: "Issue" },
    () => openPickerByKey("L"),
    enabled,
  );
}

export function StatusPicker({
  states,
  value,
  onChange,
  children,
}: {
  states: SyncedWorkflowState[];
  value: string | null;
  onChange: (stateId: string) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Change status"
      tooltip="Change status"
      emptyText="No matching statuses"
      shortcut="S"
      selected={value ? [value] : []}
      onSelect={onChange}
      options={numbered(orderedStates(states), 1).map(({ item: s, shortcut }) => ({
        value: s.id,
        label: s.name,
        shortcut,
        icon: <StateIcon state={s} states={states} />,
        preview: <StatePreview state={s} states={states} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function PriorityPicker({
  value,
  onChange,
  children,
}: {
  value: Priority;
  onChange: (p: Priority) => void;
  children: ReactElement;
}) {
  // Menu order puts urgent first and "No priority" first, like Linear.
  const order = [0, 1, 2, 3, 4] as const;
  return (
    <OptionPicker
      label="Set priority"
      tooltip="Set priority"
      placeholder="Set priority to…"
      emptyText="No matching priorities"
      shortcut="P"
      selected={[String(value)]}
      onSelect={(v) => onChange(Number(v) as Priority)}
      options={order.map((p) => ({
        value: String(p),
        label: PRIORITIES[p].label,
        shortcut: String(p),
        icon: <PriorityIcon level={p} className="text-muted-foreground" />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function AssigneePicker({
  users,
  value,
  onChange,
  children,
}: {
  users: SyncedUser[];
  value: string | null;
  onChange: (userId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Assign to"
      tooltip="Assign to"
      emptyText="No matching people"
      shortcut="A"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        {
          value: "none",
          label: "No assignee",
          shortcut: "0",
          icon: <UserRound className="size-4 text-muted-foreground" aria-hidden="true" />,
        },
        ...numbered(pickableUsers(users, [value]), 1).map(({ item: u, shortcut }) => ({
          value: u.id,
          label: u.name,
          shortcut,
          keywords: u.username ? [u.username] : undefined,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
          preview: <UserCard user={u} />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function LabelsPicker({
  labels,
  value,
  onChange,
  children,
}: {
  labels: (Pick<SyncedLabel, "id" | "name" | "color"> &
    Partial<Pick<SyncedLabel, "parentId" | "isGroup" | "archivedAt" | "teamId" | "description">>)[];
  value: string[];
  onChange: (labelIds: string[]) => void;
  children: ReactElement;
}) {
  const byId = new Map(labels.map((l) => [l.id, l]));
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;
  return (
    <OptionPicker
      label="Add labels"
      tooltip="Add labels"
      emptyText="No matching labels"
      shortcut="L"
      multiple
      selected={value}
      onSelect={(id) => {
        if (value.includes(id)) return onChange(value.filter((v) => v !== id));
        // One label per group: picking another label of the same group replaces it.
        const group = parentOf(id);
        onChange([...value.filter((v) => !group || parentOf(v) !== group), id]);
      }}
      // Groups hold labels; they're never applied themselves. Archived labels are offered only
      // where they're already applied, so they can still be taken off.
      options={labels
        .filter((l) => !l.isGroup && (!l.archivedAt || value.includes(l.id)))
        .map((l) => {
          const name = l.parentId ? `${byId.get(l.parentId)?.name ?? ""} › ${l.name}` : l.name;
          return {
            value: l.id,
            label: name,
            preview: <LabelPreview label={l} title={name} />,
            icon: (
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: l.color }}
              />
            ),
          };
        })}
    >
      {children}
    </OptionPicker>
  );
}

export function EstimatePicker({
  value,
  onChange,
  children,
}: {
  value: number | null;
  onChange: (estimate: number | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set estimate"
      tooltip="Set estimate"
      selected={[value === null ? "none" : String(value)]}
      onSelect={(v) => onChange(v === "none" ? null : Number(v))}
      options={[
        {
          value: "none",
          label: "No estimate",
          icon: <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        },
        ...ESTIMATES.filter((e) => e > 0).map((e) => ({
          value: String(e),
          label: `${e} ${e === 1 ? "point" : "points"}`,
          icon: <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function TeamPicker({
  teams,
  value,
  onChange,
  children,
}: {
  teams: SyncedTeam[];
  value: string;
  onChange: (teamId: string) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Move to team"
      tooltip="Move to team"
      selected={[value]}
      onSelect={onChange}
      options={teams.map((t) => ({
        value: t.id,
        label: t.name,
        keywords: [t.key],
        icon: <TeamIcon team={t} />,
        preview: <TeamPreview team={t} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function ParentPicker({
  issues,
  teamKey,
  value,
  onChange,
  children,
}: {
  issues: SyncedIssue[];
  teamKey: string;
  value: string | null;
  onChange: (parentId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set parent issue"
      tooltip="Set parent issue"
      limit={50}
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        { value: "none", label: "No parent" },
        ...issues.map((i) => ({
          value: i.id,
          label: `${teamKey}-${i.number} ${i.title}`,
          preview: <IssuePreview issue={i} />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

/** Projects the issue can join: those shared with its team. */
export function ProjectPicker({
  projects,
  value,
  onChange,
  children,
}: {
  projects: SyncedProject[];
  value: string | null;
  onChange: (projectId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Add to project"
      tooltip="Add to project"
      emptyText="No matching projects"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        {
          value: "none",
          label: "No project",
          shortcut: "0",
          icon: <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        },
        ...projects.map((p) => ({
          value: p.id,
          label: p.name,
          icon: <ProjectIcon project={p} className="size-3.5" />,
          preview: <ProjectPreview project={p} />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function MilestonePicker({
  milestones,
  value,
  onChange,
  children,
}: {
  milestones: SyncedMilestone[];
  value: string | null;
  onChange: (milestoneId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set milestone"
      tooltip="Set milestone"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        { value: "none", label: "No milestone" },
        ...milestones.map((m) => ({
          value: m.id,
          label: m.name,
          icon: <Diamond className="size-3.5 text-muted-foreground" aria-hidden="true" />,
          preview: <MilestonePreview milestone={m} />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

const QUICK_DATES: { label: string; days: number }[] = [
  { label: "Today", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "In one week", days: 7 },
  { label: "In two weeks", days: 14 },
];

export function DueDatePicker({
  value,
  onChange,
  children,
}: {
  value: string | null;
  onChange: (dueDate: string | null) => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const set = (v: string | null) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1">
        {QUICK_DATES.map((q) => (
          <button
            key={q.label}
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            onClick={() => set(toIsoDate(new Date(Date.now() + q.days * 86_400_000)))}
          >
            {q.label}
          </button>
        ))}
        <div className="mt-1 border-t px-2 pt-2 pb-1.5">
          <Label htmlFor="due-date-input" className="mb-1.5 text-xs text-muted-foreground">
            Custom date
          </Label>
          <Input
            id="due-date-input"
            type="date"
            className="h-8 text-[13px]"
            value={value ?? ""}
            onChange={(e) => e.target.value && set(e.target.value)}
          />
        </div>
        {value && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full justify-start px-2 text-[13px] font-normal text-destructive hover:text-destructive"
            onClick={() => set(null)}
          >
            Remove due date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
