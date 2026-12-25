/** Gallery: a card per project with a cover in its color, progress, health, dates and people. */
import { PROJECT_STATUSES } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Diamond } from "lucide-react";
import { ProjectIcon, ProjectStatusIcon } from "#/features/issues/index.ts";
import { formatPlanned } from "../../components/planned-date-picker.tsx";
import type { RowGroup } from "../model/query.ts";
import type { ProjectRow } from "../model/rows.ts";
import { AvatarStack, dueText, Health, ProgressBar, peopleOf, projectColor } from "./bits.tsx";

export function GalleryView({
  groups,
  grouped,
  workspaceKey,
}: {
  groups: RowGroup[];
  grouped: boolean;
  workspaceKey: string;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:px-6">
      {groups.map((g) => (
        <section key={g.key} aria-label={grouped ? g.label : "Projects"} className="mb-6 last:mb-0">
          {grouped && (
            <h2 className="mb-3 flex items-center gap-2 text-[13px] font-medium">
              {g.label}
              <span className="font-normal text-muted-foreground tabular-nums">
                {g.rows.length}
              </span>
            </h2>
          )}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
            {g.rows.map((r) => (
              <li key={r.project.id}>
                <GalleryCard row={r} workspaceKey={workspaceKey} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function GalleryCard({ row: r, workspaceKey }: { row: ProjectRow; workspaceKey: string }) {
  const color = projectColor(r);
  const status = PROJECT_STATUSES.find((s) => s.id === r.project.status);
  const due = dueText(r);
  const target =
    r.project.targetDate && r.project.targetDateResolution
      ? formatPlanned({ date: r.project.targetDate, resolution: r.project.targetDateResolution })
      : null;
  return (
    <Link
      to="/$workspace/project/$projectId"
      params={{ workspace: workspaceKey, projectId: r.project.id }}
      className="group/card flex h-full flex-col overflow-hidden rounded-xl border bg-background text-[13px] shadow-xs outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <span
        className="relative flex h-24 items-end p-3"
        style={{
          background: `radial-gradient(120% 140% at 0% 0%, ${color}55, transparent 60%), linear-gradient(135deg, ${color}26, ${color}0d)`,
        }}
      >
        <span className="flex size-10 items-center justify-center rounded-xl border bg-background shadow-sm">
          <ProjectIcon project={r.project} className="size-5" />
        </span>
        <span className="absolute top-3 right-3 flex items-center gap-1.5">
          {r.teams.slice(0, 2).map((t) => (
            <span
              key={t.id}
              className="rounded-md bg-background/80 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground backdrop-blur"
            >
              {t.key}
            </span>
          ))}
        </span>
      </span>
      <span className="flex flex-1 flex-col gap-3 p-3">
        <span className="flex flex-col gap-1">
          <span className="truncate font-semibold group-hover/card:underline">
            {r.project.name}
          </span>
          <span className="line-clamp-2 min-h-8 text-[12px] text-muted-foreground">
            {r.project.summary || "No summary"}
          </span>
        </span>
        <span className="flex items-center gap-3 text-[12px]">
          <span className="flex items-center gap-1.5">
            <ProjectStatusIcon status={r.project.status} progress={r.progress} />
            {status?.label}
          </span>
          <Health health={r.health} tinted className="text-[12px]" />
        </span>
        <span className="flex flex-col gap-1.5">
          <span className="flex justify-between text-[11px] text-muted-foreground">
            <span>
              {r.stats.total ? `${r.stats.done} of ${r.stats.total} issues` : "No issues yet"}
            </span>
            {r.stats.total > 0 && (
              <span className="tabular-nums">{Math.round(r.progress * 100)}%</span>
            )}
          </span>
          <ProgressBar row={r} />
        </span>
        <span className="mt-auto flex items-center gap-2 border-t pt-3 text-[12px] text-muted-foreground">
          {r.milestones.length > 0 && (
            <span
              className="flex min-w-0 items-center gap-1"
              title={`${r.milestones.length} milestones`}
            >
              <Diamond className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{r.nextMilestone?.name ?? r.milestones.length}</span>
            </span>
          )}
          {target && (
            <span className={cn(due?.late && "text-red-600 dark:text-red-400")} title={due?.text}>
              {target}
            </span>
          )}
          <AvatarStack users={peopleOf(r)} className="ml-auto" />
        </span>
      </span>
    </Link>
  );
}
