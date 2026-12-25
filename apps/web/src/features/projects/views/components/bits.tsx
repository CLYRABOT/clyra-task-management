/** Small pieces every projects view uses: layout icons, health, progress against time, people. */
import type { ProjectHealth, SyncedUser } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import {
  CalendarDays,
  ChartGantt,
  Gauge,
  HeartPulse,
  LayoutGrid,
  type LucideIcon,
  SquareKanban,
  Table2,
} from "lucide-react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { healthName } from "../model/fields.ts";
import { daysBetween, type ProjectRow, todayIso } from "../model/rows.ts";
import type { Layout } from "../model/views.ts";

export const LAYOUT_ICONS: Record<Layout, LucideIcon> = {
  table: Table2,
  portfolio: HeartPulse,
  board: SquareKanban,
  gallery: LayoutGrid,
  timeline: ChartGantt,
  calendar: CalendarDays,
  workload: Gauge,
};

const HEALTH_DOT: Record<ProjectHealth, string> = {
  on_track: "bg-emerald-500",
  at_risk: "bg-amber-500",
  off_track: "bg-red-500",
};

const HEALTH_TEXT: Record<ProjectHealth, string> = {
  on_track: "text-emerald-600 dark:text-emerald-400",
  at_risk: "text-amber-600 dark:text-amber-400",
  off_track: "text-red-600 dark:text-red-400",
};

/** "● On track"; a dash before the first update. `tinted` colors the words too. */
export function Health({
  health,
  tinted,
  className,
}: {
  health: ProjectHealth | null;
  tinted?: boolean;
  className?: string;
}) {
  if (!health) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        tinted && HEALTH_TEXT[health],
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", HEALTH_DOT[health])} />
      {healthName(health)}
    </span>
  );
}

/** The bar's color: red when off track or late, amber at risk or close, green otherwise. */
export function rowTone(r: ProjectRow): "red" | "amber" | "green" | "muted" {
  if (r.health === "off_track" || r.overdue) return "red";
  if (r.health === "at_risk") return "amber";
  // Behind schedule: less done than time gone, by a clear margin.
  if (r.elapsed !== null && r.stats.total > 0 && r.elapsed - r.progress > 0.25) return "amber";
  return r.stats.total ? "green" : "muted";
}

const TONE: Record<ReturnType<typeof rowTone>, string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  green: "bg-emerald-500",
  muted: "bg-muted-foreground/40",
};

/**
 * Issues done as a bar, with a tick where today falls between start and target: work ahead of
 * the tick is on pace, work behind it is late.
 */
export function ProgressBar({ row, className }: { row: ProjectRow; className?: string }) {
  const pct = Math.round(row.progress * 100);
  return (
    // biome-ignore lint/a11y/useSemanticElements: <meter> can't draw the time-elapsed tick
    <div
      role="meter"
      aria-label="Progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`${pct}% done${row.elapsed !== null ? `, ${Math.round(row.elapsed * 100)}% of the time gone` : ""}`}
      className={cn("relative h-1.5 w-full rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width]", TONE[rowTone(row)])}
        style={{ width: `${Math.max(pct, row.stats.total ? 2 : 0)}%` }}
      />
      {row.elapsed !== null && (
        <span
          aria-hidden="true"
          className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/80"
          style={{ left: `${row.elapsed * 100}%` }}
        />
      )}
    </div>
  );
}

/** Overlapping avatars, then "+N". */
export function AvatarStack({
  users,
  max = 3,
  className,
}: {
  users: SyncedUser[];
  max?: number;
  className?: string;
}) {
  if (users.length === 0) return null;
  const shown = users.slice(0, max);
  return (
    <span
      className={cn("inline-flex items-center", className)}
      title={users.map((u) => u.name).join(", ")}
    >
      <span className="flex -space-x-1.5">
        {shown.map((u) => (
          <UserAvatar
            key={u.id}
            id={u.id}
            name={u.name}
            image={u.image}
            className="size-5 ring-2 ring-background"
          />
        ))}
      </span>
      {users.length > max && (
        <span className="ml-1.5 text-[12px] text-muted-foreground">+{users.length - max}</span>
      )}
    </span>
  );
}

/** "Dec 18" this year, "Jan 29 ’27" otherwise. */
export function shortDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const sameYear = d.getUTCFullYear() === new Date().getFullYear();
  const md = d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  return sameYear ? md : `${md} ’${String(d.getUTCFullYear()).slice(2)}`;
}

/** People on a project: the lead first, then members, once each. */
export function peopleOf(r: ProjectRow): SyncedUser[] {
  const out = r.lead ? [r.lead] : [];
  for (const m of r.members) if (!out.some((u) => u.id === m.id)) out.push(m);
  return out;
}

/** "3 days late", "Due today", "in 12 days"; null without a target or once closed. */
export function dueText(r: ProjectRow): { text: string; late: boolean } | null {
  if (!r.targetEnd || !r.open) return null;
  const days = daysBetween(todayIso(), r.targetEnd);
  if (days < 0) return { text: `${-days} ${-days === 1 ? "day" : "days"} late`, late: true };
  if (days === 0) return { text: "Due today", late: false };
  if (days <= 60) return { text: `in ${days} ${days === 1 ? "day" : "days"}`, late: false };
  return null;
}

/** A project's color, or a neutral one when it has none. */
export const projectColor = (r: ProjectRow) => r.project.color ?? "#71717a";
