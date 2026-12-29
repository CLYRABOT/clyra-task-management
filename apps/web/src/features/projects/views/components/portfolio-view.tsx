/**
 * Portfolio: one line per project that answers "is it going well?": health, progress against
 * time, open work, the next milestone and how far the target is.
 */
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Diamond } from "lucide-react";
import { ProjectIcon, relativeTime } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { formatPlanned } from "../../components/planned-date-picker.tsx";
import type { RowGroup } from "../model/query.ts";
import type { ProjectRow } from "../model/rows.ts";
import { dueText, Health, ProgressBar, shortDay } from "./bits.tsx";

const GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 md:grid-cols-[minmax(0,2.2fr)_110px_minmax(140px,1.4fr)_90px_minmax(0,1.2fr)_120px]";

export function PortfolioView({
  groups,
  grouped,
  workspaceKey,
}: {
  groups: RowGroup[];
  grouped: boolean;
  workspaceKey: string;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div
        className={cn(
          GRID,
          "sticky top-0 z-[2] hidden h-9 border-b bg-background px-4 text-[12px] text-muted-foreground md:grid md:px-6",
        )}
        aria-hidden="true"
      >
        <span>Project</span>
        <span>Health</span>
        <span>Progress</span>
        <span className="text-right">Issues</span>
        <span>Next milestone</span>
        <span>Target</span>
      </div>
      {groups.map((g) => (
        <section key={g.key} aria-label={grouped ? g.label : "Projects"}>
          {grouped && (
            <h2 className="sticky top-9 z-[1] flex h-9 items-center gap-2 border-b bg-muted/40 px-4 text-[13px] font-medium backdrop-blur md:px-6">
              {g.label}
              <span className="font-normal text-muted-foreground tabular-nums">
                {g.rows.length}
              </span>
            </h2>
          )}
          <ul>
            {g.rows.map((r) => (
              <PortfolioRow key={r.project.id} row={r} workspaceKey={workspaceKey} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function PortfolioRow({ row: r, workspaceKey }: { row: ProjectRow; workspaceKey: string }) {
  return (
    <li>
      <Link
        to="/$workspace/project/$projectId"
        params={{ workspace: workspaceKey, projectId: r.project.id }}
        className={cn(
          GRID,
          "min-h-16 border-b px-4 py-2.5 text-[13px] outline-none hover:bg-accent/40 focus-visible:bg-accent/40 md:px-6",
        )}
      >
        <ProjectCell row={r} />
        <span className="hidden md:block">
          <Health health={r.health} tinted className="text-[12px] font-medium" />
        </span>
        <span className="hidden items-center gap-2.5 md:flex">
          <ProgressBar row={r} className="flex-1" />
          <span className="w-9 shrink-0 text-right text-[12px] text-muted-foreground tabular-nums">
            {r.stats.total ? `${Math.round(r.progress * 100)}%` : "—"}
          </span>
        </span>
        <IssuesCell stats={r.stats} />
        <MilestoneCell milestone={r.nextMilestone} />
        <TargetCell row={r} />
      </Link>
    </li>
  );
}

function ProjectCell({ row: r }: { row: ProjectRow }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-lg border"
        style={{ backgroundColor: `${r.project.color ?? "#71717a"}14` }}
      >
        <ProjectIcon project={r.project} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{r.project.name}</span>
          {r.teams.map((t) => (
            <span key={t.id} className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {t.key}
            </span>
          ))}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          {r.lead && (
            <>
              <UserAvatar
                id={r.lead.id}
                name={r.lead.name}
                image={r.lead.image}
                className="size-4"
              />
              <span className="truncate">{r.lead.name}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className={cn("shrink-0", r.stale && "text-amber-600 dark:text-amber-400")}>
            {r.lastUpdateAt ? `Updated ${relativeTime(r.lastUpdateAt)}` : "No updates yet"}
          </span>
        </span>
      </span>
    </span>
  );
}

function IssuesCell({ stats }: { stats: ProjectRow["stats"] }) {
  return (
    <span className="hidden text-right tabular-nums md:block">
      {stats.total ? (
        <>
          {stats.done}
          <span className="text-muted-foreground">/{stats.total}</span>
          {stats.overdue > 0 && (
            <span className="block text-[11px] text-red-600 dark:text-red-400">
              {stats.overdue} overdue
            </span>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}
    </span>
  );
}

function MilestoneCell({ milestone }: { milestone: ProjectRow["nextMilestone"] }) {
  return (
    <span className="hidden min-w-0 items-center gap-1.5 md:flex">
      {milestone ? (
        <>
          <Diamond className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{milestone.name}</span>
          {milestone.targetDate && (
            <span className="shrink-0 text-[12px] text-muted-foreground">
              {shortDay(milestone.targetDate)}
            </span>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}
    </span>
  );
}

function TargetCell({ row: r }: { row: ProjectRow }) {
  const due = dueText(r);
  const target =
    r.project.targetDate && r.project.targetDateResolution
      ? formatPlanned({ date: r.project.targetDate, resolution: r.project.targetDateResolution })
      : null;
  return (
    <span className="flex flex-col items-end text-right md:items-start md:text-left">
      <span className={cn("text-[13px]", !target && "text-muted-foreground")}>{target ?? "—"}</span>
      {due && (
        <span
          className={cn(
            "text-[11px]",
            due.late ? "text-red-600 dark:text-red-400" : "text-muted-foreground",
          )}
        >
          {due.text}
        </span>
      )}
    </span>
  );
}
