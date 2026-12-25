import {
  PRIORITIES,
  type Priority,
  type SyncedLabel,
  type SyncedProject,
  type SyncedUser,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Kbd } from "@clyra/ui/components/kbd";
import {
  Picker,
  PickerAction,
  PickerContent,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerSeparator,
  PickerSub,
  PickerTrigger,
  usePicker,
} from "@clyra/ui/composition/picker";
import { cn } from "@clyra/ui/lib/utils";
import {
  Box,
  ChartColumn,
  CircleDot,
  ListFilter,
  PanelRight,
  Plus,
  SignalHigh,
  Tag,
  UserRound,
  X,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { filterCount, orderedStates } from "../lib/view.ts";
import {
  clearFilters,
  openCreateIssue,
  toggleFilter,
  togglePanel,
  useIssuesUi,
} from "../ui-store.ts";
import { StateIcon } from "./bits.tsx";
import { LabelPreview, ProjectPreview, StatePreview } from "./picker-previews.tsx";
import { ProjectIcon } from "./project-bits.tsx";
import { UserCard } from "./user-hover-card.tsx";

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

/** Round icon button for the toolbar's right side (filter, display, insights, details). */
export function ToolbarIconButton({
  label,
  active,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & { label: string; active?: boolean }) {
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={label}
      title={label}
      className={cn(
        "relative size-7 rounded-full text-muted-foreground shadow-none hover:text-foreground [&_svg:not([class*='size-'])]:size-3.5",
        active &&
          "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

type FilterKey = "stateIds" | "assigneeIds" | "priorities" | "labelIds" | "projectIds";

type FilterValue = {
  value: string;
  label: string;
  icon?: ReactNode;
  preview?: ReactNode;
};

/**
 * One field of the filter menu: its row opens a multi-select of values beside it (on click,
 * ArrowRight or the ▸), each value with the same hover card the property pickers show.
 */
function FilterField({
  field,
  label,
  icon,
  values,
  selected,
  onToggle,
}: {
  field: FilterKey;
  label: string;
  icon: ReactNode;
  values: FilterValue[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const { openSub } = usePicker("FilterField");
  return (
    <PickerSub
      multiple
      closeOnSelect={false}
      value={selected}
      label={`Filter by ${label.toLowerCase()}`}
      contentClassName="w-60"
      trigger={
        <PickerItem
          value={field}
          icon={icon}
          meta={selected.length > 0 ? selected.length : undefined}
          onSelect={() => openSub(field)}
        >
          {label}
        </PickerItem>
      }
    >
      <PickerSearch placeholder={`${label}…`} />
      <PickerList>
        <PickerEmpty>No results</PickerEmpty>
        {values.map((v) => (
          <PickerItem
            key={v.value}
            value={v.value}
            textValue={v.label}
            icon={v.icon}
            preview={v.preview}
            previewClassName="w-72 p-0"
            onSelect={onToggle}
          >
            {v.label}
          </PickerItem>
        ))}
      </PickerList>
    </PickerSub>
  );
}

export function FilterMenu({
  states,
  users,
  labels,
  projects = [],
}: {
  states: SyncedWorkflowState[];
  users: SyncedUser[];
  labels: SyncedLabel[];
  projects?: SyncedProject[];
}) {
  const filters = useIssuesUi((s) => s.filters);
  const count = filterCount(filters);
  const iconClass = "size-3.5 text-muted-foreground";
  const fields: {
    field: FilterKey;
    label: string;
    icon: ReactNode;
    values: FilterValue[];
    parse?: (v: string) => number;
  }[] = [
    {
      field: "stateIds",
      label: "Status",
      icon: <CircleDot className={iconClass} aria-hidden="true" />,
      values: orderedStates(states).map((s) => ({
        value: s.id,
        label: s.name,
        icon: <StateIcon state={s} states={states} />,
        preview: <StatePreview state={s} states={states} />,
      })),
    },
    {
      field: "assigneeIds",
      label: "Assignee",
      icon: <UserRound className={iconClass} aria-hidden="true" />,
      values: [
        { value: "none", label: "No assignee", icon: <UserRound className={iconClass} /> },
        ...users.map((u) => ({
          value: u.id,
          label: u.name,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
          preview: <UserCard user={u} />,
        })),
      ],
    },
    {
      field: "priorities",
      label: "Priority",
      icon: <SignalHigh className={iconClass} aria-hidden="true" />,
      parse: Number,
      values: PRIORITIES.map((p) => ({
        value: String(p.value),
        label: p.label,
        icon: <PriorityIcon level={p.value as Priority} className="text-muted-foreground" />,
      })),
    },
    {
      field: "labelIds",
      label: "Label",
      icon: <Tag className={iconClass} aria-hidden="true" />,
      values: labels.map((l) => ({
        value: l.id,
        label: l.name,
        icon: (
          <span
            aria-hidden="true"
            className="size-2 rounded-full"
            style={{ backgroundColor: l.color }}
          />
        ),
        preview: <LabelPreview label={l} title={l.name} />,
      })),
    },
    ...(projects.length > 0
      ? [
          {
            field: "projectIds" as const,
            label: "Project",
            icon: <Box className={iconClass} aria-hidden="true" />,
            values: [
              { value: "none", label: "No project", icon: <Box className={iconClass} /> },
              ...projects.map((p) => ({
                value: p.id,
                label: p.name,
                icon: <ProjectIcon project={p} className="size-3.5" />,
                preview: <ProjectPreview project={p} />,
              })),
            ],
          },
        ]
      : []),
  ];

  return (
    <Picker value={null} closeOnSelect={false}>
      <PickerTrigger asChild>
        <ToolbarIconButton
          label={count > 0 ? `Filter, ${count} active` : "Filter"}
          active={count > 0}
        >
          <ListFilter aria-hidden="true" />
          {count > 0 && (
            <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[9px] font-semibold text-primary-foreground tabular-nums">
              {count}
            </span>
          )}
        </ToolbarIconButton>
      </PickerTrigger>
      <PickerContent label="Filter" align="end" className="w-56">
        <PickerSearch placeholder="Filter…" />
        <PickerList>
          <PickerEmpty>No results</PickerEmpty>
          {fields.map(({ field, label, icon, values, parse }) => (
            <FilterField
              key={field}
              field={field}
              label={label}
              icon={icon}
              values={values}
              selected={(filters[field] as (string | number)[]).map(String)}
              onToggle={(v) =>
                // Priorities are numbers in the filter state; the rows' values are strings.
                parse
                  ? toggleFilter("priorities", parse(v) as Priority)
                  : toggleFilter(field as Exclude<FilterKey, "priorities">, v)
              }
            />
          ))}
          {count > 0 && (
            <>
              <PickerSeparator />
              <PickerAction icon={<X />} onSelect={clearFilters}>
                Clear filters
              </PickerAction>
            </>
          )}
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

/** Toggles the Insights panel (a chart of the issues in view). */
export function InsightsButton() {
  const open = useIssuesUi((s) => s.panel === "insights");
  return (
    <ToolbarIconButton
      label={open ? "Close insights" : "Insights"}
      aria-pressed={open}
      active={open}
      onClick={() => togglePanel("insights")}
    >
      <ChartColumn aria-hidden="true" />
    </ToolbarIconButton>
  );
}

/** Toggles the Details panel (counts by assignee, label, priority and project); Ctrl/⌘+I. */
export function DetailsButton() {
  const open = useIssuesUi((s) => s.panel === "details");
  const toggle = () => togglePanel("details");
  useShortcut(
    { id: "issues.details", keys: "ctrl+i", label: "Toggle details", group: "Issues" },
    toggle,
  );
  useShortcut(
    { id: "issues.details.mac", keys: "meta+i", label: "Toggle details", group: "Issues" },
    toggle,
  );
  return (
    <ToolbarIconButton
      label={open ? "Close details" : "Open details"}
      aria-pressed={open}
      aria-keyshortcuts="Control+I"
      active={open}
      onClick={toggle}
    >
      <PanelRight aria-hidden="true" />
    </ToolbarIconButton>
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
  projects = [],
}: {
  states: SyncedWorkflowState[];
  users: SyncedUser[];
  labels: SyncedLabel[];
  projects?: SyncedProject[];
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
    ...filters.projectIds.map((id) => ({
      key: `pr${id}`,
      label: `Project: ${id === "none" ? "None" : (projects.find((p) => p.id === id)?.name ?? "?")}`,
      onRemove: () => toggleFilter("projectIds", id),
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
