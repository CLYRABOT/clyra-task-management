/**
 * The numbers above every view, from all the page's projects (not just the filtered ones), and
 * the quick filters. A counter that matches a quick filter toggles it.
 */
import { cn } from "@clyra/ui/lib/utils";
import {
  AlarmClock,
  Eye,
  EyeOff as EyeOffIcon,
  HeartPulse,
  type LucideIcon,
  UserRound,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ProjectRow } from "../model/rows.ts";
import { QUICK_FILTERS, type QuickFilter } from "../model/views.ts";

type Counter = {
  label: string;
  value: number;
  detail: string;
  /** Red when there is something to look at. */
  alert?: boolean;
  quick?: QuickFilter;
};

const parts = (xs: [number, string][]) =>
  xs
    .filter(([n]) => n > 0)
    .map(([n, s]) => `${n} ${s}`)
    .join(" · ") || "None";

function summarize(rows: ProjectRow[]) {
  let started = 0;
  let planned = 0;
  let paused = 0;
  let atRisk = 0;
  let offTrack = 0;
  let overdue = 0;
  let attention = 0;
  let ending = 0;
  let doneThisMonth = 0;
  let open = 0;
  let total = 0;
  let done = 0;
  for (const r of rows) {
    if (r.project.status === "started") started++;
    if (r.project.status === "planned") planned++;
    if (r.project.status === "paused") paused++;
    if (r.needsAttention) attention++;
    if (r.open && r.health === "at_risk") atRisk++;
    if (r.open && r.health === "off_track") offTrack++;
    if (r.overdue) overdue++;
    if (r.endingSoon) ending++;
    doneThisMonth += r.stats.doneThisMonth;
    open += r.stats.open;
    if (r.project.status === "started") {
      total += r.stats.total;
      done += r.stats.done;
    }
  }
  return {
    started,
    planned,
    paused,
    atRisk,
    offTrack,
    overdue,
    attention,
    ending,
    doneThisMonth,
    open,
    total,
    done,
  };
}

export function SummaryStrip({
  rows,
  quick,
  onToggle,
}: {
  rows: ProjectRow[];
  quick: QuickFilter[];
  onToggle: (q: QuickFilter) => void;
}) {
  const {
    started,
    planned,
    paused,
    atRisk,
    offTrack,
    overdue,
    attention,
    ending,
    doneThisMonth,
    open,
    total,
    done,
  } = summarize(rows);

  const counters: Counter[] = [
    {
      label: "Active projects",
      value: started,
      detail: parts([
        [planned, "planned"],
        [paused, "paused"],
      ]),
    },
    {
      label: "Need a look",
      value: attention,
      detail: parts([
        [overdue, "overdue"],
        [offTrack, "off track"],
        [atRisk, "at risk"],
      ]),
      alert: attention > 0,
      quick: "attention",
    },
    {
      label: "Issues done this month",
      value: doneThisMonth,
      detail: `${open} open · ${ending} ending in 30 days`,
    },
    {
      label: "Progress on active work",
      value: total ? Math.round((done / total) * 100) : 0,
      detail: `${done} of ${total} issues done`,
    },
  ];

  return (
    <section aria-label="Summary" className="grid grid-cols-2 border-b lg:grid-cols-4">
      {counters.map((c, i) => {
        const pressed = c.quick ? quick.includes(c.quick) : undefined;
        const body = (
          <>
            <span className="text-[13px] text-muted-foreground">{c.label}</span>
            <span
              className={cn(
                "text-[22px] leading-tight tabular-nums",
                c.alert && "text-red-600 dark:text-red-400",
              )}
            >
              {c.value}
              {i === 3 && "%"}
            </span>
            <span className="truncate text-[13px] text-muted-foreground">{c.detail}</span>
          </>
        );
        const cls = cn(
          "flex min-w-0 flex-col items-start gap-1 px-4 py-4 text-left md:px-6",
          i > 0 && "border-l",
          i === 2 && "max-lg:border-l-0 max-lg:border-t",
          i === 3 && "max-lg:border-t",
        );
        return c.quick ? (
          <button
            key={c.label}
            type="button"
            aria-pressed={pressed}
            onClick={() => onToggle(c.quick as QuickFilter)}
            className={cn(
              cls,
              "outline-none transition-colors hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset",
              pressed && "bg-accent/40",
            )}
          >
            {body}
          </button>
        ) : (
          <div key={c.label} className={cls}>
            {body}
          </div>
        );
      })}
    </section>
  );
}

const QUICK_ICONS: Record<QuickFilter, LucideIcon> = {
  mine: UserRound,
  attention: HeartPulse,
  ending: AlarmClock,
  stale: Eye,
};

const chip =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-background px-3 text-[13px] outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:border-foreground/30 aria-pressed:bg-accent aria-pressed:text-foreground";

function Chip({
  pressed,
  icon: Icon,
  onClick,
  children,
}: {
  pressed: boolean;
  icon: LucideIcon;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-pressed={pressed} className={chip} onClick={onClick}>
      <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
      {children}
    </button>
  );
}

export function QuickFilters({
  quick,
  hideClosed,
  onToggle,
  onHideClosed,
}: {
  quick: QuickFilter[];
  hideClosed: boolean;
  onToggle: (q: QuickFilter) => void;
  onHideClosed: (hide: boolean) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-1.5" aria-label="Quick filters">
      {QUICK_FILTERS.map((q) => (
        <Chip
          key={q.id}
          pressed={quick.includes(q.id)}
          icon={QUICK_ICONS[q.id]}
          onClick={() => onToggle(q.id)}
        >
          {q.label}
        </Chip>
      ))}
      <Chip pressed={hideClosed} icon={EyeOffIcon} onClick={() => onHideClosed(!hideClosed)}>
        Hide closed
      </Chip>
    </fieldset>
  );
}
