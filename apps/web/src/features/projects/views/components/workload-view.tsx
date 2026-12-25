/**
 * Workload: open issues in the projects on screen, per assignee and week of due date, against a
 * weekly capacity. Counted in issues or estimate points. Expand a person to split their work by
 * project; open a cell to see its issues. Rows are virtualized, so large teams stay smooth.
 */
import type { SyncedIssue, SyncedTeam, SyncedUser } from "@clyra/domain";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, Minus, Plus, UserRound } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { ProjectIcon, useOpenProjectIssues } from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { daysBetween, type ProjectRow, todayIso } from "../model/rows.ts";
import type { ProjectsView } from "../model/views.ts";
import { shortDay } from "./bits.tsx";

const WEEKS = 8;
const NAME_W = 240;
const PERSON_H = 44;
const PROJECT_H = 36;
const HEAD_H = 49;
const UNASSIGNED = "__none";

type Bucket = string;
type Cells = Map<Bucket, SyncedIssue[]>;
type Person = {
  id: string;
  user: SyncedUser | undefined;
  cells: Cells;
  all: SyncedIssue[];
  projects: { row: ProjectRow; cells: Cells; all: SyncedIssue[] }[];
};
type Item =
  | { kind: "person"; key: string; person: Person }
  | {
      kind: "project";
      key: string;
      person: Person;
      row: ProjectRow;
      cells: Cells;
      all: SyncedIssue[];
    };

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (iso: string) =>
  addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

const md = (iso: string, withMonth: boolean) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, {
    month: withMonth ? "short" : undefined,
    day: "numeric",
    timeZone: "UTC",
  });
/** "Dec 21 – 27", or "Dec 28 – Jan 3" across months. */
const range = (start: string, end: string) =>
  `${md(start, true)} – ${md(end, start.slice(0, 7) !== end.slice(0, 7))}`;

const add = (cells: Cells, bucket: Bucket, issue: SyncedIssue) =>
  cells.set(bucket, [...(cells.get(bucket) ?? []), issue]);

export function WorkloadView({
  workspaceId,
  workspaceKey,
  rows,
  users,
  teams,
  view,
  onChange,
}: {
  workspaceId: string;
  workspaceKey: string;
  rows: ProjectRow[];
  users: SyncedUser[];
  teams: SyncedTeam[];
  view: ProjectsView;
  onChange: (patch: Partial<ProjectsView>) => void;
}) {
  const issues = useOpenProjectIssues(workspaceId);
  const today = todayIso();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);
  const points = view.workloadUnit === "points";

  const columns = useMemo(() => {
    const monday = mondayOf(today);
    const weeks = Array.from({ length: WEEKS }, (_, i) => {
      const start = addDays(monday, i * 7);
      return { id: `w${i}`, start, end: addDays(start, 6) };
    });
    return { monday, weeks, last: addDays(monday, WEEKS * 7 - 1) };
  }, [today]);

  const people = useMemo(() => {
    const bucketOf = (due: string | null): Bucket => {
      if (!due) return "none";
      if (due < today) return "overdue";
      if (due > columns.last) return "later";
      return `w${Math.floor(daysBetween(columns.monday, due) / 7)}`;
    };
    const rowById = new Map(rows.map((r) => [r.project.id, r]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const map = new Map<string, Person>();
    for (const issue of issues) {
      const row = issue.projectId ? rowById.get(issue.projectId) : undefined;
      if (!row) continue;
      const id = issue.assigneeId ?? UNASSIGNED;
      let p = map.get(id);
      if (!p) {
        p = { id, user: userById.get(id), cells: new Map(), all: [], projects: [] };
        map.set(id, p);
      }
      const bucket = bucketOf(issue.dueDate);
      add(p.cells, bucket, issue);
      p.all.push(issue);
      let pr = p.projects.find((x) => x.row === row);
      if (!pr) {
        pr = { row, cells: new Map(), all: [] };
        p.projects.push(pr);
      }
      add(pr.cells, bucket, issue);
      pr.all.push(issue);
    }
    // Most loaded first; unassigned work last.
    return [...map.values()].sort((a, b) => {
      if (a.id === UNASSIGNED) return 1;
      if (b.id === UNASSIGNED) return -1;
      return b.all.length - a.all.length;
    });
  }, [issues, rows, users, columns, today]);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const p of people) {
      out.push({ kind: "person", key: p.id, person: p });
      if (expanded.has(p.id))
        for (const pr of p.projects)
          out.push({
            kind: "project",
            key: `${p.id}:${pr.row.project.id}`,
            person: p,
            row: pr.row,
            cells: pr.cells,
            all: pr.all,
          });
    }
    return out;
  }, [people, expanded]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (items[i]?.kind === "person" ? PERSON_H : PROJECT_H),
    getItemKey: (i) => items[i]?.key ?? i,
    paddingStart: HEAD_H,
    overscan: 10,
  });
  const virtual = virtualizer.getVirtualItems();

  const measure = (list: SyncedIssue[] | undefined) =>
    !list ? 0 : points ? list.reduce((n, i) => n + (i.estimate ?? 0), 0) : list.length;
  const teamKey = useMemo(() => new Map(teams.map((t) => [t.id, t.key])), [teams]);
  const buckets: { id: Bucket; label: string; sub?: string }[] = [
    { id: "overdue", label: "Overdue" },
    ...columns.weeks.map((w, i) => ({
      id: w.id,
      label: i === 0 ? "This week" : i === 1 ? "Next week" : range(w.start, w.end),
      sub: i < 2 ? range(w.start, w.end) : undefined,
    })),
    { id: "later", label: "Later" },
    { id: "none", label: "No date" },
  ];
  const grid = `${NAME_W}px 72px repeat(${buckets.length}, minmax(86px, 1fr))`;
  const minWidth = NAME_W + 72 + buckets.length * 86;
  const totalOpen = people.reduce((n, p) => n + p.all.length, 0);
  const unit = points ? "pts" : "";

  const toggle = (id: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 flex-wrap items-center gap-3 border-b px-4 md:px-6">
        <fieldset className="flex items-center rounded-md border p-0.5" aria-label="Count">
          {(["issues", "points"] as const).map((u) => (
            <button
              key={u}
              type="button"
              aria-pressed={view.workloadUnit === u}
              onClick={() => onChange({ workloadUnit: u })}
              className="h-6 rounded px-2 text-[12px] text-muted-foreground capitalize outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {u}
            </button>
          ))}
        </fieldset>
        <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          Capacity per week
          <span className="flex items-center rounded-md border">
            <button
              type="button"
              aria-label="Lower capacity"
              disabled={view.capacity <= 1}
              onClick={() => onChange({ capacity: view.capacity - 1 })}
              className="flex size-6 items-center justify-center hover:text-foreground disabled:opacity-40"
            >
              <Minus className="size-3" aria-hidden="true" />
            </button>
            <span className="w-7 text-center text-[12px] font-medium text-foreground tabular-nums">
              {view.capacity}
            </span>
            <button
              type="button"
              aria-label="Raise capacity"
              disabled={view.capacity >= 200}
              onClick={() => onChange({ capacity: view.capacity + 1 })}
              className="flex size-6 items-center justify-center hover:text-foreground disabled:opacity-40"
            >
              <Plus className="size-3" aria-hidden="true" />
            </button>
          </span>
          {points ? "points" : "issues"}
        </span>
        <span className="hidden items-center gap-3 text-[12px] text-muted-foreground lg:flex">
          <Legend className="bg-emerald-500/20" label="Under" />
          <Legend className="bg-amber-500/25" label="Near" />
          <Legend className="bg-red-500/25" label="Over capacity" />
        </span>
        <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">
          {totalOpen} open {totalOpen === 1 ? "issue" : "issues"} · {people.length}{" "}
          {people.length === 1 ? "person" : "people"}
        </span>
      </div>

      {people.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground">
          No open issues in these projects.
        </div>
      ) : (
        <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
          <div style={{ minWidth, height: virtualizer.getTotalSize() }} className="relative">
            <div
              className="sticky top-0 z-[3] grid border-b bg-background text-[12px] text-muted-foreground"
              style={{ gridTemplateColumns: grid, height: HEAD_H }}
            >
              <div className="sticky left-0 z-[1] flex items-end bg-background px-4 pb-2">
                Person
              </div>
              <div className="flex items-end justify-end border-l px-2 pb-2">Total</div>
              {buckets.map((b) => (
                <div
                  key={b.id}
                  className={cn(
                    "flex flex-col justify-end border-l px-2 pb-2 text-right",
                    b.id === "w0" && "text-foreground",
                  )}
                  title={b.sub}
                >
                  <span className={cn("truncate", b.id === "w0" && "font-medium")}>{b.label}</span>
                  {b.sub && <span className="truncate text-[10px]">{b.sub}</span>}
                </div>
              ))}
            </div>
            {virtual.map((v) => {
              const item = items[v.index];
              if (!item) return null;
              const isPerson = item.kind === "person";
              const cells = isPerson ? item.person.cells : item.cells;
              const all = isPerson ? item.person.all : item.all;
              const p = item.person;
              return (
                <div
                  key={item.key}
                  className={cn(
                    "group/row absolute inset-x-0 grid border-b",
                    !isPerson && "border-border/50 bg-muted/20",
                  )}
                  style={{
                    gridTemplateColumns: grid,
                    height: v.size,
                    transform: `translateY(${v.start}px)`,
                    top: 0,
                  }}
                >
                  <div
                    className={cn(
                      "sticky left-0 z-[1] flex min-w-0 items-center gap-2 bg-background px-3 text-[13px] group-hover/row:bg-subtle",
                      !isPerson && "bg-muted/20 pl-10",
                    )}
                  >
                    {isPerson ? (
                      <button
                        type="button"
                        aria-expanded={expanded.has(p.id)}
                        aria-label={`${expanded.has(p.id) ? "Collapse" : "Expand"} ${p.user?.name ?? "Unassigned"}`}
                        onClick={() => toggle(p.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      >
                        {expanded.has(p.id) ? (
                          <ChevronDown
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRight
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        )}
                        {p.user ? (
                          <UserAvatar
                            id={p.user.id}
                            name={p.user.name}
                            image={p.user.image}
                            className="size-6"
                          />
                        ) : (
                          <span className="flex size-6 items-center justify-center rounded-full border border-dashed">
                            <UserRound
                              className="size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </span>
                        )}
                        <span className="truncate font-medium">{p.user?.name ?? "Unassigned"}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {p.projects.length} {p.projects.length === 1 ? "project" : "projects"}
                        </span>
                      </button>
                    ) : (
                      <Link
                        to="/$workspace/project/$projectId"
                        params={{ workspace: workspaceKey, projectId: item.row.project.id }}
                        className="flex min-w-0 items-center gap-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40"
                      >
                        <ProjectIcon project={item.row.project} className="size-3.5" />
                        <span className="truncate">{item.row.project.name}</span>
                      </Link>
                    )}
                  </div>
                  <div className="flex items-center justify-end border-l px-2 text-[13px] font-medium tabular-nums">
                    {measure(all)}
                    {unit && (
                      <span className="ml-0.5 text-[10px] text-muted-foreground">{unit}</span>
                    )}
                  </div>
                  {buckets.map((b) => (
                    <WorkCell
                      key={b.id}
                      issues={cells.get(b.id)}
                      value={measure(cells.get(b.id))}
                      bucket={b.id}
                      label={`${p.user?.name ?? "Unassigned"}, ${b.label}`}
                      capacity={isPerson && b.id.startsWith("w") ? view.capacity : null}
                      strong={isPerson}
                      teamKey={teamKey}
                      workspaceKey={workspaceKey}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden="true" className={cn("size-2.5 rounded-sm", className)} />
      {label}
    </span>
  );
}

/** Heat against capacity for week cells; overdue work is always red. */
function tone(value: number, bucket: Bucket, capacity: number | null) {
  if (value === 0) return "";
  if (bucket === "overdue") return "text-red-600 dark:text-red-400";
  if (capacity === null) return "";
  const ratio = value / capacity;
  if (ratio > 1) return "bg-red-500/20 text-red-700 dark:text-red-300";
  if (ratio >= 0.75) return "bg-amber-500/20 text-amber-800 dark:text-amber-300";
  return "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300";
}

function WorkCell({
  issues,
  value,
  bucket,
  label,
  capacity,
  strong,
  teamKey,
  workspaceKey,
}: {
  issues: SyncedIssue[] | undefined;
  value: number;
  bucket: Bucket;
  label: string;
  capacity: number | null;
  strong: boolean;
  teamKey: Map<string, string>;
  workspaceKey: string;
}) {
  const cls = cn(
    "flex h-full items-center justify-end border-l px-2 text-[13px] tabular-nums",
    tone(value, bucket, capacity),
    strong && value > 0 && "font-medium",
  );
  if (!issues?.length)
    return (
      <div className={cn(cls, "text-muted-foreground/40")}>
        <span aria-hidden="true">·</span>
        <span className="sr-only">{label}: none</span>
      </div>
    );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${issues.length} ${issues.length === 1 ? "issue" : "issues"}`}
          className={cn(
            cls,
            "outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset dark:hover:brightness-125",
          )}
        >
          {value || issues.length}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-80 w-80 flex-col gap-0.5 overflow-y-auto p-1.5"
      >
        <span className="px-2 py-1 text-[11px] text-muted-foreground">{label}</span>
        {issues.map((i) => {
          const identifier = `${teamKey.get(i.teamId) ?? "?"}-${i.number}`;
          return (
            <Link
              key={i.id}
              to="/$workspace/issue/$identifier"
              params={{ workspace: workspaceKey, identifier }}
              className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <PriorityIcon level={i.priority} className="text-muted-foreground" />
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {identifier}
              </span>
              <span className="truncate">{i.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                {i.estimate !== null && `${i.estimate}p · `}
                {i.dueDate ? shortDay(i.dueDate) : ""}
              </span>
            </Link>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
