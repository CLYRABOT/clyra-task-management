/**
 * Timeline: each project as a bar from start to target on a week, month or quarter scale, with
 * milestones and a today line. Drag a bar to move it, drag its ends to change the dates; a
 * project without dates is scheduled by clicking its row. Dates set here are exact days.
 */
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, Diamond } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ProjectIcon, updateProject } from "#/features/issues/index.ts";
import type { RowGroup } from "../model/query.ts";
import { daysBetween, type ProjectRow, todayIso } from "../model/rows.ts";
import { TIMELINE_SCALES, type TimelineScale } from "../model/views.ts";
import { dueText, projectColor } from "./bits.tsx";

const DAY_PX: Record<TimelineScale, number> = { week: 36, month: 12, quarter: 4 };
const LABEL_W = 260;
const ROW_H = 40;
const HEAD_H = 52;
const ignore = () => {};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const addMonths = (iso: string, n: number) => {
  const d = new Date(`${monthStart(iso)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: "UTC" });

type Item =
  { kind: "group"; key: string; group: RowGroup } | { kind: "row"; key: string; row: ProjectRow };

type Drag = {
  id: string;
  mode: "move" | "start" | "end";
  originX: number;
  start: string;
  end: string;
  /** Current preview. */
  next: { start: string; end: string };
  moved: boolean;
};

export function TimelineView({
  groups,
  grouped,
  scale,
  canEdit,
  workspaceKey,
  onScale,
}: {
  groups: RowGroup[];
  grouped: boolean;
  scale: TimelineScale;
  canEdit: boolean;
  workspaceKey: string;
  onScale: (scale: TimelineScale) => void;
}) {
  const today = todayIso();
  const px = DAY_PX[scale];
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // The range covers every bar plus some air, and at least a few months around today.
  const rows = groups.flatMap((g) => g.rows);
  const range = useMemo(() => {
    let lo = addMonths(today, -2);
    let hi = addMonths(today, 6);
    for (const r of rows) {
      if (r.span && r.span.start < lo) lo = r.span.start;
      if (r.span && r.span.end > hi) hi = r.span.end;
    }
    const start = addMonths(lo, -1);
    const end = addMonths(hi, 2);
    return { start, days: daysBetween(start, end) };
  }, [rows, today]);
  const x = (iso: string) => daysBetween(range.start, iso) * px;
  const width = range.days * px;

  const months = useMemo(() => {
    const out: { iso: string; left: number; width: number }[] = [];
    for (
      let m = range.start;
      daysBetween(m, addDays(range.start, range.days)) > 0;
      m = addMonths(m, 1)
    ) {
      const next = addMonths(m, 1);
      out.push({
        iso: m,
        left: daysBetween(range.start, m) * px,
        width: daysBetween(m, next) * px,
      });
    }
    return out;
  }, [range, px]);

  const ticks = useMemo(() => {
    const out: { iso: string; label: string }[] = [];
    if (scale === "week") {
      for (let i = 0; i < range.days; i++) {
        const iso = addDays(range.start, i);
        out.push({ iso, label: String(Number(iso.slice(8))) });
      }
    } else if (scale === "month") {
      // Mondays.
      const first = new Date(`${range.start}T00:00:00Z`).getUTCDay();
      for (let i = (8 - first) % 7; i < range.days; i += 7) {
        const iso = addDays(range.start, i);
        out.push({ iso, label: String(Number(iso.slice(8))) });
      }
    }
    return out;
  }, [range, scale]);

  const scrollToToday = (smooth: boolean) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({
      left: x(today) - (el.clientWidth - LABEL_W) / 3,
      behavior: smooth ? "smooth" : "auto",
    });
  };
  // Open on today, and again when the scale changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the scale should re-center
  useEffect(() => scrollToToday(false), [scale]);

  const startDrag = (r: ProjectRow, mode: Drag["mode"], e: ReactPointerEvent) => {
    if (!canEdit || !r.span || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const span = r.span;
    const state: Drag = {
      id: r.project.id,
      mode,
      originX: e.clientX,
      start: span.start,
      end: span.end,
      next: span,
      moved: false,
    };
    setDrag(state);
    const move = (ev: PointerEvent) => {
      const d = Math.round((ev.clientX - state.originX) / px);
      let start = state.start;
      let end = state.end;
      if (mode === "move") {
        start = addDays(state.start, d);
        end = addDays(state.end, d);
      } else if (mode === "start") {
        start = addDays(state.start, d);
        if (start > end) start = end;
      } else {
        end = addDays(state.end, d);
        if (end < start) end = start;
      }
      state.moved = state.moved || d !== 0;
      state.next = { start, end };
      setDrag({ ...state });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (state.moved && (state.next.start !== state.start || state.next.end !== state.end))
        void updateProject(r.project.workspaceId, r.project.id, {
          startDate: { date: state.next.start, resolution: "day" },
          targetDate: { date: state.next.end, resolution: "day" },
        }).catch(ignore);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const schedule = (r: ProjectRow, e: React.MouseEvent<HTMLDivElement>) => {
    if (!canEdit || r.span) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const start = addDays(range.start, Math.floor((e.clientX - rect.left) / px));
    // Keep a target that is already set; otherwise plan two weeks.
    const end = r.targetEnd && r.targetEnd >= start ? r.targetEnd : addDays(start, 13);
    void updateProject(r.project.workspaceId, r.project.id, {
      startDate: { date: start, resolution: "day" },
      targetDate: { date: end, resolution: "day" },
    }).catch(ignore);
  };

  // Group headers and rows as one list; only the rows on screen render.
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const g of groups) {
      if (grouped) out.push({ kind: "group", key: `g:${g.key}`, group: g });
      if (grouped && collapsed.has(g.key)) continue;
      for (const r of g.rows) out.push({ kind: "row", key: `${g.key}:${r.project.id}`, row: r });
    }
    return out;
  }, [groups, grouped, collapsed]);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (items[i]?.kind === "group" ? 36 : ROW_H),
    getItemKey: (i) => items[i]?.key ?? i,
    paddingStart: HEAD_H,
    overscan: 8,
  });
  const virtual = virtualizer.getVirtualItems();
  const padTop = Math.max(0, (virtual[0]?.start ?? HEAD_H) - HEAD_H);
  const padBottom = Math.max(
    0,
    virtualizer.getTotalSize() - (virtual.at(-1)?.end ?? virtualizer.getTotalSize()),
  );

  const toggleGroup = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4 md:px-6">
        <fieldset className="flex items-center rounded-md border p-0.5" aria-label="Scale">
          {TIMELINE_SCALES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={scale === s.id}
              onClick={() => onScale(s.id)}
              className="h-6 rounded px-2 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {s.label}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={() => scrollToToday(true)}
          className="h-7 rounded-md border px-2.5 text-[12px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          Today
        </button>
        {canEdit && (
          <span className="ml-auto hidden text-[12px] text-muted-foreground md:inline">
            Drag bars to move, drag their ends to change dates
          </span>
        )}
      </div>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: LABEL_W + width }}>
          {/* Header */}
          <div
            className="sticky top-0 z-[3] flex border-b bg-background"
            style={{ height: HEAD_H }}
          >
            <div
              className="sticky left-0 z-[4] flex shrink-0 items-end border-r bg-background px-4 pb-2 text-[12px] text-muted-foreground"
              style={{ width: LABEL_W }}
            >
              Project
            </div>
            <div className="relative" style={{ width }}>
              {months.map((m) => (
                <div
                  key={m.iso}
                  className="absolute top-0 h-full border-l text-[12px]"
                  style={{ left: m.left, width: m.width }}
                >
                  <span className="sticky left-[268px] inline-block px-2 pt-1.5 font-medium">
                    {scale === "quarter"
                      ? fmt(m.iso, { month: "short" }) +
                        (m.iso.slice(5, 7) === "01" ? ` ${m.iso.slice(0, 4)}` : "")
                      : fmt(m.iso, { month: "long", year: "numeric" })}
                  </span>
                </div>
              ))}
              {ticks.map((t) => (
                <span
                  key={t.iso}
                  className={cn(
                    "absolute bottom-1.5 -translate-x-1/2 text-[10px] tabular-nums text-muted-foreground",
                    t.iso === today && "font-semibold text-primary",
                  )}
                  style={{ left: x(t.iso) + px / 2 }}
                >
                  {t.label}
                </span>
              ))}
            </div>
          </div>

          {/* Grid lines and today, behind the rows */}
          <div
            className="pointer-events-none absolute bottom-0"
            style={{ top: HEAD_H, left: LABEL_W, width }}
          >
            {months.map((m) => (
              <span
                key={m.iso}
                className="absolute inset-y-0 border-l border-border/60"
                style={{ left: m.left }}
              />
            ))}
            {scale === "week" &&
              ticks
                .filter((t) => [0, 6].includes(new Date(`${t.iso}T00:00:00Z`).getUTCDay()))
                .map((t) => (
                  <span
                    key={t.iso}
                    className="absolute inset-y-0 bg-muted/40"
                    style={{ left: x(t.iso), width: px }}
                  />
                ))}
            <span
              className="absolute inset-y-0 z-[2] w-px bg-primary"
              style={{ left: x(today) + px / 2 }}
            >
              <span className="absolute top-0 left-1/2 -translate-x-1/2 rounded-b bg-primary px-1 text-[10px] font-medium text-primary-foreground">
                Today
              </span>
            </span>
          </div>

          {padTop > 0 && <div style={{ height: padTop }} />}
          {virtual.map((v) => {
            const item = items[v.index];
            if (!item) return null;
            if (item.kind === "group") {
              const g = item.group;
              const isCollapsed = collapsed.has(g.key);
              return (
                <div key={item.key} className="relative flex h-9 border-b bg-muted/40">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleGroup(g.key)}
                    className="sticky left-0 z-[2] flex items-center gap-2 px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    )}
                    {g.label}
                    <span className="font-normal text-muted-foreground tabular-nums">
                      {g.rows.length}
                    </span>
                  </button>
                </div>
              );
            }
            const r = item.row;
            const preview = drag?.id === r.project.id ? drag.next : r.span;
            return (
              <div
                key={item.key}
                className="group/row flex border-b border-border/60"
                style={{ height: ROW_H }}
              >
                <Link
                  to="/$workspace/project/$projectId"
                  params={{ workspace: workspaceKey, projectId: r.project.id }}
                  className="sticky left-0 z-[2] flex shrink-0 items-center gap-2 border-r bg-background px-4 text-[13px] outline-none group-hover/row:bg-subtle focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
                  style={{ width: LABEL_W }}
                >
                  <ProjectIcon project={r.project} />
                  <span className="truncate">{r.project.name}</span>
                  {dueText(r)?.late && (
                    <span className="ml-auto shrink-0 text-[11px] text-red-600 dark:text-red-400">
                      Late
                    </span>
                  )}
                </Link>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: click-to-schedule is a pointer shortcut; dates are also set on the project page */}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
                <div
                  className={cn("relative", canEdit && !r.span && "cursor-copy")}
                  style={{ width }}
                  onClick={(e) => schedule(r, e)}
                >
                  {preview ? (
                    <Bar
                      row={r}
                      left={x(preview.start)}
                      width={(daysBetween(preview.start, preview.end) + 1) * px}
                      label={
                        drag?.id === r.project.id
                          ? `${fmt(preview.start, { month: "short", day: "numeric" })} – ${fmt(preview.end, { month: "short", day: "numeric" })}`
                          : null
                      }
                      canEdit={canEdit}
                      active={drag?.id === r.project.id}
                      onPointerDown={(mode, e) => startDrag(r, mode, e)}
                    />
                  ) : r.targetEnd ? (
                    <span
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                      style={{ left: x(r.targetEnd) + px / 2 }}
                      title={`Target ${r.targetEnd}`}
                    >
                      <Diamond
                        className="size-3.5 fill-current"
                        style={{ color: projectColor(r) }}
                        aria-hidden="true"
                      />
                    </span>
                  ) : (
                    canEdit && (
                      <span className="sticky left-[272px] flex h-full items-center px-3 text-[12px] text-muted-foreground/0 group-hover/row:text-muted-foreground">
                        Click to schedule
                      </span>
                    )
                  )}
                  {preview &&
                    r.milestones.map(
                      (m) =>
                        m.targetDate && (
                          <span
                            key={m.id}
                            title={`${m.name} · ${m.targetDate}`}
                            className="pointer-events-auto absolute top-0.5 z-[1] -translate-x-1/2"
                            style={{ left: x(m.targetDate) + px / 2 }}
                          >
                            <Diamond
                              className="size-2.5 fill-background text-foreground/70"
                              aria-hidden="true"
                            />
                            <span className="sr-only">
                              Milestone {m.name}, {m.targetDate}
                            </span>
                          </span>
                        ),
                    )}
                </div>
              </div>
            );
          })}
          {padBottom > 0 && <div style={{ height: padBottom }} />}
        </div>
      </div>
    </div>
  );
}

function Bar({
  row: r,
  left,
  width,
  label,
  canEdit,
  active,
  onPointerDown,
}: {
  row: ProjectRow;
  left: number;
  width: number;
  label: string | null;
  canEdit: boolean;
  active: boolean;
  onPointerDown: (mode: Drag["mode"], e: ReactPointerEvent) => void;
}) {
  const color = projectColor(r);
  const narrow = width < 120;
  const pct = Math.round(r.progress * 100);
  return (
    <div
      className={cn(
        "group/bar absolute top-1/2 flex h-6 -translate-y-1/2 items-center rounded-md border text-[12px] select-none",
        canEdit && "cursor-grab active:cursor-grabbing",
        active && "ring-2 ring-primary/40",
      )}
      style={{ left, width, backgroundColor: `${color}22`, borderColor: `${color}66` }}
      onPointerDown={(e) => onPointerDown("move", e)}
      role="img"
      aria-label={`${r.project.name}: ${r.span?.start} to ${r.span?.end}, ${pct}% done`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 rounded-l-[5px]"
        style={{ width: `${pct}%`, backgroundColor: `${color}55` }}
      />
      <span
        className={cn(
          "sticky left-[268px] truncate px-2 font-medium",
          narrow && "absolute left-full ml-1 overflow-visible px-0 whitespace-nowrap",
        )}
      >
        {label ?? r.project.name}
        {!label && r.stats.total > 0 && !narrow && (
          <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{pct}%</span>
        )}
      </span>
      {canEdit && (
        <>
          <span
            aria-hidden="true"
            onPointerDown={(e) => onPointerDown("start", e)}
            className="absolute inset-y-0 -left-1 w-2.5 cursor-ew-resize rounded-l-md opacity-0 group-hover/bar:opacity-100 after:absolute after:inset-y-1 after:left-1 after:w-0.5 after:rounded after:bg-foreground/50"
          />
          <span
            aria-hidden="true"
            onPointerDown={(e) => onPointerDown("end", e)}
            className="absolute inset-y-0 -right-1 w-2.5 cursor-ew-resize rounded-r-md opacity-0 group-hover/bar:opacity-100 after:absolute after:inset-y-1 after:right-1 after:w-0.5 after:rounded after:bg-foreground/50"
          />
        </>
      )}
    </div>
  );
}
