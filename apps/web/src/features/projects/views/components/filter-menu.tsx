/**
 * Filtering by value: the toolbar's Filter menu (a sub-list per field), the column header's
 * "Filter column" list, and the chips that show and clear what's active.
 */
import {
  PRIORITIES,
  PROJECT_HEALTH,
  PROJECT_STATUSES,
  type Priority,
  type SyncedInitiative,
  type SyncedProjectLabel,
  type SyncedTeam,
  type SyncedUser,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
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
import { ListFilter, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  ProjectLabelPreview,
  ProjectStatusIcon,
  TeamIcon,
  TeamPreview,
  UserCard,
} from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { HealthIcon } from "../../components/health.tsx";
import { FIELDS, NONE } from "../model/fields.ts";
import type { ColumnId, ProjectsView } from "../model/views.ts";
import { COLUMNS } from "./columns.tsx";

export type FilterValue = { value: string; label: string; icon?: ReactNode; preview?: ReactNode };

export type FilterSources = {
  users: SyncedUser[];
  teams: SyncedTeam[];
  labels: SyncedProjectLabel[];
  initiatives: SyncedInitiative[];
};

/** The columns you can filter by value, in menu order. */
export const FILTERABLE: ColumnId[] = [
  "status",
  "health",
  "priority",
  "lead",
  "members",
  "teams",
  "labels",
  "initiatives",
];

const none = (label: string, column: ColumnId): FilterValue => {
  const Icon = COLUMNS[column].icon;
  return {
    value: NONE,
    label,
    icon: <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />,
  };
};

const person = (u: SyncedUser): FilterValue => ({
  value: u.id,
  label: u.name,
  icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
  preview: <UserCard user={u} />,
});

/** The values a column can be filtered by, with the same icons the cells use. */
export function filterValues(column: ColumnId, src: FilterSources): FilterValue[] {
  switch (column) {
    case "status":
      return PROJECT_STATUSES.map((s) => ({
        value: s.id,
        label: s.label,
        icon: <ProjectStatusIcon status={s.id} />,
      }));
    case "health":
      return [
        ...PROJECT_HEALTH.map((h) => ({
          value: h.id,
          label: h.name,
          icon: <HealthIcon health={h.id} />,
        })),
        none("No updates", "health"),
      ];
    case "priority":
      return PRIORITIES.map((p) => ({
        value: String(p.value),
        label: p.label,
        icon: <PriorityIcon level={p.value as Priority} className="text-muted-foreground" />,
      }));
    case "lead":
      return [none("No lead", "lead"), ...src.users.map(person)];
    case "members":
      return [none("No members", "members"), ...src.users.map(person)];
    case "teams":
      return [
        none("No team", "teams"),
        ...src.teams.map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TeamIcon team={t} />,
          preview: <TeamPreview team={t} />,
        })),
      ];
    case "labels":
      return [
        none("No labels", "labels"),
        ...src.labels.map((l) => ({
          value: l.id,
          label: l.name,
          icon: (
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ backgroundColor: l.color }}
            />
          ),
          preview: <ProjectLabelPreview label={l} />,
        })),
      ];
    case "initiatives":
      return [
        none("No initiative", "initiatives"),
        ...src.initiatives.map((i) => ({ value: i.id, label: i.name })),
      ];
    default:
      return [];
  }
}

/** A view's filters with one value toggled on or off for a column. */
export function toggleValue(
  filters: ProjectsView["filters"],
  column: ColumnId,
  value: string,
): ProjectsView["filters"] {
  const current = filters.find((f) => f.column === column)?.values ?? [];
  const values = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  const rest = filters.filter((f) => f.column !== column);
  return values.length ? [...rest, { column, values }] : rest;
}

function ValueList({
  values,
  onToggle,
}: {
  values: FilterValue[];
  onToggle: (value: string) => void;
}) {
  return (
    <>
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
    </>
  );
}

function FieldSub({
  column,
  values,
  selected,
  onToggle,
}: {
  column: ColumnId;
  values: FilterValue[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const { openSub } = usePicker("FieldSub");
  const Icon = COLUMNS[column].icon;
  const label = FIELDS[column].label;
  return (
    <PickerSub
      multiple
      closeOnSelect={false}
      value={selected}
      label={`Filter by ${label.toLowerCase()}`}
      contentClassName="w-60"
      trigger={
        <PickerItem
          value={column}
          icon={<Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />}
          meta={selected.length > 0 ? selected.length : undefined}
          onSelect={() => openSub(column)}
        >
          {label}
        </PickerItem>
      }
    >
      <PickerSearch placeholder={`${label}…`} />
      <PickerList>
        <PickerEmpty>No results</PickerEmpty>
        <ValueList values={values} onToggle={onToggle} />
      </PickerList>
    </PickerSub>
  );
}

/** The toolbar's Filter button. */
export function FilterMenu({
  view,
  sources,
  onChange,
}: {
  view: ProjectsView;
  sources: FilterSources;
  onChange: (filters: ProjectsView["filters"]) => void;
}) {
  const count = view.filters.reduce((n, f) => n + f.values.length, 0);
  return (
    <Picker value={null} closeOnSelect={false}>
      <PickerTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="h-7 gap-1.5 px-2 text-muted-foreground data-[active=true]:text-foreground"
          data-active={count > 0}
          aria-label={count > 0 ? `Filter, ${count} active` : "Filter"}
        >
          <ListFilter className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Filter</span>
          {count > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground tabular-nums">
              {count}
            </span>
          )}
        </Button>
      </PickerTrigger>
      <PickerContent label="Filter" align="end" className="w-56">
        <PickerSearch placeholder="Filter by…" />
        <PickerList>
          <PickerEmpty>No results</PickerEmpty>
          {FILTERABLE.map((column) => (
            <FieldSub
              key={column}
              column={column}
              values={filterValues(column, sources)}
              selected={view.filters.find((f) => f.column === column)?.values ?? []}
              onToggle={(v) => onChange(toggleValue(view.filters, column, v))}
            />
          ))}
          {count > 0 && (
            <>
              <PickerSeparator />
              <PickerAction icon={<X />} onSelect={() => onChange([])}>
                Clear filters
              </PickerAction>
            </>
          )}
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

/** One column's value list, for the header menu: the picker opens on its own trigger. */
export function ColumnFilterPicker({
  column,
  view,
  sources,
  open,
  onOpenChange,
  onChange,
  children,
}: {
  column: ColumnId;
  view: ProjectsView;
  sources: FilterSources;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (filters: ProjectsView["filters"]) => void;
  children: ReactNode;
}) {
  const selected = view.filters.find((f) => f.column === column)?.values ?? [];
  const label = FIELDS[column].label;
  return (
    <Picker multiple value={selected} closeOnSelect={false} open={open} onOpenChange={onOpenChange}>
      <PickerTrigger asChild>{children}</PickerTrigger>
      <PickerContent label={`Filter by ${label.toLowerCase()}`} className="w-60">
        <PickerSearch placeholder={`${label}…`} />
        <PickerList>
          <PickerEmpty>No results</PickerEmpty>
          <ValueList
            values={filterValues(column, sources)}
            onToggle={(v) => onChange(toggleValue(view.filters, column, v))}
          />
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

/** "Status is Started, Paused ×" for each active filter. */
export function FilterChips({
  view,
  sources,
  onChange,
}: {
  view: ProjectsView;
  sources: FilterSources;
  onChange: (filters: ProjectsView["filters"]) => void;
}) {
  if (view.filters.length === 0) return null;
  return (
    <>
      {view.filters.map((f) => {
        const known = filterValues(f.column, sources);
        const names = f.values.map((v) => known.find((k) => k.value === v)?.label ?? "Unknown");
        const Icon = COLUMNS[f.column].icon;
        return (
          <span
            key={f.column}
            className="inline-flex h-6 max-w-72 items-center gap-1.5 rounded-md border bg-background pr-0.5 pl-2 text-[12px]"
          >
            <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 text-muted-foreground">{FIELDS[f.column].label}</span>
            <span className="shrink-0 text-muted-foreground">
              {f.values.length > 1 ? "is any of" : "is"}
            </span>
            <span className="truncate font-medium">{names.join(", ")}</span>
            <button
              type="button"
              aria-label={`Remove ${FIELDS[f.column].label.toLowerCase()} filter`}
              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => onChange(view.filters.filter((x) => x.column !== f.column))}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        );
      })}
    </>
  );
}
