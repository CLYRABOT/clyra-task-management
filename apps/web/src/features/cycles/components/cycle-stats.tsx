/** Progress of one cycle: a stacked bar and the scope / started / completed / success numbers. */
import {
  addDays,
  type CycleStats,
  cycleSuccess,
  daysBetween,
  type SyncedCycle,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { shortDate } from "#/features/issues/index.ts";

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

export function CycleProgressBar({ stats, className }: { stats: CycleStats; className?: string }) {
  return (
    <div
      role="img"
      aria-label={`${stats.completed} of ${stats.scope} completed, ${stats.started} started`}
      className={cn("flex h-1.5 overflow-hidden rounded-full bg-muted", className)}
    >
      <div className="bg-primary" style={{ width: `${pct(stats.completed, stats.scope)}%` }} />
      <div className="bg-amber-500/80" style={{ width: `${pct(stats.started, stats.scope)}%` }} />
    </div>
  );
}

export function CycleNumbers({ stats }: { stats: CycleStats }) {
  const success = cycleSuccess(stats);
  const items = [
    { label: "Scope", value: String(stats.scope), hint: stats.scope === 1 ? "issue" : "issues" },
    { label: "Started", value: String(stats.started), hint: `${pct(stats.started, stats.scope)}%` },
    {
      label: "Completed",
      value: String(stats.completed),
      hint: `${pct(stats.completed, stats.scope)}%`,
    },
    {
      label: "Success",
      value: success === null ? "–" : `${Math.round(success * 100)}%`,
      hint: "completed + ¼ started",
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-[12px] text-muted-foreground">{i.label}</dt>
          <dd className="flex items-baseline gap-1.5">
            <span className="text-lg font-semibold tabular-nums">{i.value}</span>
            <span className="truncate text-[12px] text-muted-foreground">{i.hint}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function daysLeftLabel(cycle: SyncedCycle, today: string): string {
  const left = daysBetween(today, cycle.endsOn);
  if (cycle.completedAt || left <= 0) return `Ended ${shortDate(addDays(cycle.endsOn, -1))}`;
  if (cycle.startsOn > today) return `Starts ${shortDate(cycle.startsOn)}`;
  return left === 1 ? "Last day" : `${left} days left`;
}
