/**
 * What each column holds, without any UI: its name, how it sorts, how it reads as plain text
 * (unique counts, CSV) and, for columns you can filter by value, which values a row has.
 */
import { PRIORITIES, PROJECT_HEALTH, PROJECT_STATUSES, periodEnd } from "@clyra/domain";
import type { ProjectRow } from "./rows.ts";
import type { ColumnId } from "./views.ts";

export type Field = {
  label: string;
  /** Null sorts last in both directions. */
  sort: (r: ProjectRow) => string | number | null;
  /** Plain text; "" means empty. */
  text: (r: ProjectRow) => string;
  /** Values for "Filter column"; absent where filtering by value makes no sense. */
  values?: (r: ProjectRow) => string[];
  /** Number columns align right. */
  numeric?: boolean;
};

/** The value standing for "not set" in value filters. */
export const NONE = "__none";

const STATUS_ORDER = PROJECT_STATUSES.map((s) => s.id);
const HEALTH_ORDER = PROJECT_HEALTH.map((h) => h.id);
const statusLabel = (r: ProjectRow) =>
  PROJECT_STATUSES.find((s) => s.id === r.project.status)?.label ?? r.project.status;
export const healthName = (h: string | null) => PROJECT_HEALTH.find((x) => x.id === h)?.name ?? "";
const orNone = (xs: string[]) => (xs.length ? xs : [NONE]);
const day = (iso: string | null) => iso?.slice(0, 10) ?? "";

export const FIELDS: Record<ColumnId, Field> = {
  name: {
    label: "Project",
    sort: (r) => r.project.name.toLowerCase(),
    text: (r) => r.project.name,
  },
  status: {
    label: "Status",
    sort: (r) => STATUS_ORDER.indexOf(r.project.status),
    text: statusLabel,
    values: (r) => [r.project.status],
  },
  health: {
    label: "Health",
    sort: (r) => (r.health ? HEALTH_ORDER.indexOf(r.health) : null),
    text: (r) => healthName(r.health),
    values: (r) => [r.health ?? NONE],
  },
  progress: {
    label: "Progress",
    sort: (r) => (r.stats.total ? r.progress : null),
    text: (r) => (r.stats.total ? `${Math.round(r.progress * 100)}%` : ""),
    numeric: true,
  },
  priority: {
    label: "Priority",
    // Urgent (1) first, "No priority" (0) last, as everywhere else.
    sort: (r) => (r.project.priority === 0 ? 5 : r.project.priority),
    text: (r) => (r.project.priority ? (PRIORITIES[r.project.priority]?.label ?? "") : ""),
    values: (r) => [String(r.project.priority)],
  },
  lead: {
    label: "Lead",
    sort: (r) => r.lead?.name.toLowerCase() ?? null,
    text: (r) => r.lead?.name ?? "",
    values: (r) => [r.project.leadId ?? NONE],
  },
  members: {
    label: "Members",
    sort: (r) => r.members.length || null,
    text: (r) => r.members.map((m) => m.name).join(", "),
    values: (r) => orNone(r.project.memberIds),
  },
  teams: {
    label: "Teams",
    sort: (r) => r.teams[0]?.name.toLowerCase() ?? null,
    text: (r) => r.teams.map((t) => t.name).join(", "),
    values: (r) => orNone(r.project.teamIds),
  },
  labels: {
    label: "Labels",
    sort: (r) => r.labels[0]?.name.toLowerCase() ?? null,
    text: (r) => r.labels.map((l) => l.name).join(", "),
    values: (r) => orNone(r.project.labelIds),
  },
  start: {
    label: "Start",
    sort: (r) => r.project.startDate,
    text: (r) => r.project.startDate ?? "",
  },
  target: {
    label: "Target",
    sort: (r) => r.targetEnd,
    text: (r) =>
      r.project.targetDate && r.project.targetDateResolution
        ? periodEnd(r.project.targetDate, r.project.targetDateResolution)
        : "",
  },
  milestone: {
    label: "Next milestone",
    sort: (r) => r.nextMilestone?.targetDate ?? (r.nextMilestone ? "9999" : null),
    text: (r) => r.nextMilestone?.name ?? "",
  },
  issues: {
    label: "Issues",
    sort: (r) => r.stats.total || null,
    text: (r) => (r.stats.total ? `${r.stats.done}/${r.stats.total}` : ""),
    numeric: true,
  },
  initiatives: {
    label: "Initiatives",
    sort: (r) => r.initiatives[0]?.name.toLowerCase() ?? null,
    text: (r) => r.initiatives.map((i) => i.name).join(", "),
    values: (r) => orNone(r.initiatives.map((i) => i.id)),
  },
  updated: {
    label: "Last update",
    sort: (r) => r.lastUpdateAt,
    text: (r) => day(r.lastUpdateAt),
  },
  created: {
    label: "Created",
    sort: (r) => r.project.createdAt,
    text: (r) => day(r.project.createdAt),
  },
  summary: {
    label: "Summary",
    sort: (r) => r.project.summary?.toLowerCase() ?? null,
    text: (r) => r.project.summary ?? "",
  },
};
