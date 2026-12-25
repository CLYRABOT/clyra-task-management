/**
 * What each filter field is called, which icon it has and which values it offers, plus how a
 * condition reads as text. Shared by the filter menu, the filter bar chips and the advanced
 * builder so all three say the same thing.
 */
import {
  INITIATIVE_STATUSES,
  PRIORITIES,
  PROJECT_HEALTH,
  type Priority,
  type ProjectHealth,
} from "@clyra/domain";
import {
  Activity,
  CalendarDays,
  CircleDashed,
  CircleDot,
  Feather,
  SignalHigh,
  Tag,
  UserPen,
  UserRound,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { ProjectLabelPreview, TeamIcon, TeamPreview, UserCard } from "#/features/issues/index.ts";
import { HealthIcon } from "#/features/projects/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { InitiativeLookups } from "../../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../../model/facts.ts";
import {
  type Condition,
  type DateField,
  type MatchContext,
  ME,
  matchesFilter,
  NONE,
  type SetField,
} from "../../../model/filters.ts";
import { InitiativeStatusIcon } from "../../initiative-bits.tsx";

const iconClass = "size-3.5 shrink-0 text-muted-foreground";

export const SET_FIELD_META: Record<SetField, { label: string; plural: string; icon: ReactNode }> =
  {
    status: { label: "Status", plural: "statuses", icon: <CircleDot className={iconClass} /> },
    priority: {
      label: "Priority",
      plural: "priorities",
      icon: <SignalHigh className={iconClass} />,
    },
    owner: { label: "Owner", plural: "owners", icon: <UserRound className={iconClass} /> },
    creator: { label: "Creator", plural: "creators", icon: <UserPen className={iconClass} /> },
    team: { label: "Contributing teams", plural: "teams", icon: <Users className={iconClass} /> },
    label: { label: "Labels", plural: "labels", icon: <Tag className={iconClass} /> },
    health: { label: "Health", plural: "health values", icon: <Activity className={iconClass} /> },
  };

/** Order of fields in the filter menu. */
export const MENU_SET_FIELDS: SetField[] = [
  "status",
  "priority",
  "owner",
  "creator",
  "team",
  "label",
  "health",
];

export const DATE_FIELD_META: Record<DateField, { label: string }> = {
  targetDate: { label: "Target date" },
  createdAt: { label: "Created" },
  updatedAt: { label: "Updated" },
  completedAt: { label: "Completed" },
};

export const DATES_ICON = <CalendarDays className={iconClass} />;
export const TEXT_ICON = <Feather className={iconClass} />;
export const TEXT_LABEL = "Title & summary";

/** A filter value. `preview` is the hover card the pickers show for an entity. */
export type ValueOption = { value: string; label: string; icon: ReactNode; preview?: ReactNode };

const dot = (color: string) => (
  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: color }} />
);
const noneIcon = <CircleDashed className={iconClass} aria-hidden="true" />;

/** The values a set field offers, in menu order ("none" and "me" first where they apply). */
export function valueOptions(field: SetField, lookups: InitiativeLookups): ValueOption[] {
  switch (field) {
    case "status":
      return INITIATIVE_STATUSES.map((s) => ({
        value: s.id,
        label: s.label,
        icon: <InitiativeStatusIcon status={s.id} />,
      }));
    case "priority":
      return PRIORITIES.map((p) => ({
        value: String(p.value),
        label: p.label,
        icon: <PriorityIcon level={p.value as Priority} className="text-muted-foreground" />,
      }));
    case "owner":
    case "creator":
      return [
        {
          value: NONE,
          label: field === "owner" ? "No owner" : "No creator",
          icon: <UserRound className={iconClass} aria-hidden="true" />,
        },
        {
          value: ME,
          label: "Current user",
          icon: <UserRound className={iconClass} aria-hidden="true" />,
        },
        ...lookups.users.map((u) => ({
          value: u.id,
          label: u.name,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
          preview: <UserCard user={u} />,
        })),
      ];
    case "team":
      return [
        { value: NONE, label: "No teams", icon: noneIcon },
        ...lookups.teams.map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TeamIcon team={t} />,
          preview: <TeamPreview team={t} />,
        })),
      ];
    case "label":
      return [
        { value: NONE, label: "No labels", icon: noneIcon },
        ...lookups.labels.map((l) => ({
          value: l.id,
          label: l.name,
          icon: dot(l.color),
          preview: <ProjectLabelPreview label={l} />,
        })),
      ];
    case "health":
      return [
        ...PROJECT_HEALTH.map((h) => ({
          value: h.id,
          label: h.name,
          icon: <HealthIcon health={h.id as ProjectHealth} />,
        })),
        { value: NONE, label: "No updates", icon: noneIcon },
      ];
  }
}

/** How many of `facts` have `value` for `field` (the "1 initiative" hint in the menu). */
export function valueCount(
  facts: readonly InitiativeFacts[],
  field: SetField,
  value: string,
  ctx: MatchContext,
): number {
  const condition: Condition = { kind: "set", field, op: "is", values: [value] };
  return facts.filter((f) => matchesFilter(condition, f, ctx)).length;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A condition as three short parts: "Owner" · "is" · "Current user". */
export function describeCondition(
  c: Condition,
  lookups: InitiativeLookups,
): { field: string; op: string; value: string } {
  switch (c.kind) {
    case "set": {
      const meta = SET_FIELD_META[c.field];
      const label = (v: string) =>
        valueOptions(c.field, lookups).find((o) => o.value === v)?.label ?? "Unknown";
      const value =
        c.values.length === 1 ? label(c.values[0] ?? "") : `${c.values.length} ${meta.plural}`;
      const op = c.op === "isNot" ? "is not" : c.values.length > 1 ? "is any of" : "is";
      return { field: meta.label, op, value };
    }
    case "date": {
      const field = DATE_FIELD_META[c.field].label;
      switch (c.op) {
        case "before":
        case "after":
          return { field, op: c.op, value: formatDay(c.date) };
        case "inLast":
          return { field, op: "in the last", value: plural(c.days, "day") };
        case "inNext":
          return { field, op: "in the next", value: plural(c.days, "day") };
        case "on":
          return { field, op: "is", value: c.day === "today" ? "Today" : "Yesterday" };
        case "empty":
          return { field, op: "is", value: "not set" };
        case "notEmpty":
          return { field, op: "is", value: "set" };
      }
      break;
    }
    case "text":
      return {
        field: TEXT_LABEL,
        op: c.op === "contains" ? "contains" : "doesn't contain",
        value: `“${c.value}”`,
      };
  }
}

export function formatDay(isoDay: string): string {
  const d = new Date(`${isoDay}T00:00:00Z`);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getUTCFullYear() === new Date().getUTCFullYear() ? undefined : "numeric",
    timeZone: "UTC",
  });
}

/** Today as YYYY-MM-DD in the viewer's time zone. */
export function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
