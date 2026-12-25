/**
 * Calendar: a month of start dates, target dates and milestones. Drag an entry to another day
 * to move that date (it becomes an exact day). Dates planned as a month or quarter show on the
 * period's last day, which is when they are due.
 */
import { periodEnd } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CalendarCheck, CalendarPlus, ChevronLeft, ChevronRight, Diamond } from "lucide-react";
import { type DragEvent, useMemo, useState } from "react";
import { ProjectIcon, updateMilestone, updateProject } from "#/features/issues/index.ts";
import { type ProjectRow, todayIso } from "../model/rows.ts";
import { projectColor } from "./bits.tsx";

type Kind = "start" | "target" | "milestone";
type Entry = {
  key: string;
  kind: Kind;
  row: ProjectRow;
  /** The milestone's id and name, for milestone entries. */
  milestone?: { id: string; name: string };
};

const KINDS: { id: Kind; label: string }[] = [
  { id: "target", label: "Targets" },
  { id: "milestone", label: "Milestones" },
  { id: "start", label: "Starts" },
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MAX_SHOWN = 3;
const ignore = () => {};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addMonths = (iso: string, n: number) => {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
/** Monday on or before the 1st, so every month shows as six whole weeks. */
const gridStart = (month: string) => {
  const dow = (new Date(`${month}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(month, -dow);
};

export function CalendarView({
  rows,
  canEdit,
  workspaceKey,
}: {
  rows: ProjectRow[];
  canEdit: boolean;
  workspaceKey: string;
}) {
  const today = todayIso();
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const [shown, setShown] = useState<Set<Kind>>(new Set(["target", "milestone"]));
  const [dragging, setDragging] = useState<Entry | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const days = useMemo(() => {
    const start = gridStart(month);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [month]);

  const byDay = useMemo(() => {
    const map = new Map<string, Entry[]>();
    const add = (day: string, e: Entry) => map.set(day, [...(map.get(day) ?? []), e]);
    for (const r of rows) {
      const p = r.project;
      if (shown.has("target") && r.targetEnd)
        add(r.targetEnd, { key: `t:${p.id}`, kind: "target", row: r });
      if (shown.has("start") && r.span)
        add(r.span.start, { key: `s:${p.id}`, kind: "start", row: r });
      if (shown.has("milestone"))
        for (const m of r.milestones)
          if (m.targetDate)
            add(periodEnd(m.targetDate, m.targetDateResolution ?? "day"), {
              key: `m:${m.id}`,
              kind: "milestone",
              row: r,
              milestone: { id: m.id, name: m.name },
            });
    }
    return map;
  }, [rows, shown]);

  const unscheduled = rows.filter((r) => !r.targetEnd).length;

  const move = (e: Entry, day: string) => {
    const date = { date: day, resolution: "day" as const };
    const { workspaceId, id } = e.row.project;
    if (e.kind === "milestone" && e.milestone)
      void updateMilestone(workspaceId, e.milestone.id, { targetDate: date }).catch(ignore);
    else if (e.kind === "target")
      void updateProject(workspaceId, id, { targetDate: date }).catch(ignore);
    else void updateProject(workspaceId, id, { startDate: date }).catch(ignore);
  };

  const dayProps = (day: string) =>
    canEdit
      ? {
          onDragOver: (ev: DragEvent) => {
            if (!dragging) return;
            ev.preventDefault();
            if (over !== day) setOver(day);
          },
          onDragLeave: (ev: DragEvent<HTMLElement>) => {
            if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setOver(null);
          },
          onDrop: (ev: DragEvent) => {
            ev.preventDefault();
            if (dragging) move(dragging, day);
            setDragging(null);
            setOver(null);
          },
        }
      : {};

  const title = new Date(`${month}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-4 md:px-6">
        <h2 className="min-w-36 text-[14px] font-medium">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label="Previous month"
          onClick={() => setMonth((m) => addMonths(m, -1))}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label="Next month"
          onClick={() => setMonth((m) => addMonths(m, 1))}
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="xs"
          className="h-7"
          onClick={() => setMonth(`${today.slice(0, 7)}-01`)}
        >
          Today
        </Button>
        <fieldset className="ml-2 flex items-center gap-1" aria-label="Show">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={shown.has(k.id)}
              onClick={() =>
                setShown((s) => {
                  const next = new Set(s);
                  if (next.has(k.id)) next.delete(k.id);
                  else next.add(k.id);
                  return next;
                })
              }
              className="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] text-muted-foreground outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:border-foreground/30 aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              <KindIcon kind={k.id} />
              {k.label}
            </button>
          ))}
        </fieldset>
        {unscheduled > 0 && (
          <span className="ml-auto hidden text-[12px] text-muted-foreground md:inline">
            {unscheduled} {unscheduled === 1 ? "project has" : "projects have"} no target date
          </span>
        )}
      </div>
      <div className="grid shrink-0 grid-cols-7 border-b text-[12px] text-muted-foreground">
        {WEEKDAYS.map((d, i) => (
          <div key={d} className={cn("px-2 py-1.5", i > 0 && "border-l")}>
            {d}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-y-auto">
        {days.map((day, i) => {
          const entries = byDay.get(day) ?? [];
          const inMonth = day.slice(0, 7) === month.slice(0, 7);
          const isToday = day === today;
          const weekend = i % 7 >= 5;
          return (
            <section
              key={day}
              aria-label={new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              })}
              {...dayProps(day)}
              className={cn(
                "flex min-h-24 min-w-0 flex-col gap-0.5 border-b p-1",
                i % 7 > 0 && "border-l",
                weekend && "bg-muted/25",
                !inMonth && "bg-muted/40",
                over === day && "bg-primary/10 ring-2 ring-primary/30 ring-inset",
              )}
            >
              <span
                className={cn(
                  "mb-0.5 flex size-6 items-center justify-center self-end rounded-full text-[12px] tabular-nums",
                  !inMonth && "text-muted-foreground/60",
                  isToday && "bg-primary font-semibold text-primary-foreground",
                )}
              >
                {Number(day.slice(8))}
              </span>
              {entries.slice(0, MAX_SHOWN).map((e) => (
                <EntryChip
                  key={e.key}
                  entry={e}
                  today={today}
                  workspaceKey={workspaceKey}
                  draggable={canEdit}
                  onDragStart={() => setDragging(e)}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                />
              ))}
              {entries.length > MAX_SHOWN && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="rounded px-1.5 py-0.5 text-left text-[11px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                      +{entries.length - MAX_SHOWN} more
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="flex w-64 flex-col gap-0.5 p-1.5">
                    {entries.map((e) => (
                      <EntryChip key={e.key} entry={e} today={today} workspaceKey={workspaceKey} />
                    ))}
                  </PopoverContent>
                </Popover>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  const Icon = kind === "milestone" ? Diamond : kind === "start" ? CalendarPlus : CalendarCheck;
  return <Icon className={cn("size-3 shrink-0", className)} aria-hidden="true" />;
}

function EntryChip({
  entry: e,
  today,
  workspaceKey,
  draggable,
  onDragStart,
  onDragEnd,
}: {
  entry: Entry;
  today: string;
  workspaceKey: string;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}) {
  const r = e.row;
  const color = projectColor(r);
  const late = e.kind === "target" && r.overdue && (r.targetEnd ?? "") < today;
  const what = e.kind === "milestone" ? "Milestone" : e.kind === "start" ? "Starts" : "Target";
  return (
    <Link
      to="/$workspace/project/$projectId"
      params={{ workspace: workspaceKey, projectId: r.project.id }}
      draggable={draggable}
      onDragStart={(ev) => {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", r.project.name);
        onDragStart?.();
      }}
      onDragEnd={onDragEnd}
      title={`${what}: ${e.milestone ? `${e.milestone.name} · ` : ""}${r.project.name}`}
      className={cn(
        "flex h-6 min-w-0 shrink-0 items-center gap-1.5 rounded-md border-l-2 px-1.5 text-[12px] outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/40 dark:hover:brightness-125",
        draggable && "cursor-grab active:cursor-grabbing",
      )}
      style={{ borderLeftColor: color, backgroundColor: `${color}1a` }}
    >
      {e.kind === "milestone" ? (
        <KindIcon kind="milestone" className="text-foreground/70" />
      ) : (
        <ProjectIcon project={r.project} className="size-3.5" />
      )}
      <span className={cn("truncate", late && "text-red-600 dark:text-red-400")}>
        {e.milestone ? e.milestone.name : r.project.name}
      </span>
      {e.kind === "start" && <KindIcon kind="start" className="ml-auto text-muted-foreground" />}
    </Link>
  );
}
