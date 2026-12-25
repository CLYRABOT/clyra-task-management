/** Board: a column per status. Dragging a card to another column changes the project's status. */
import { PROJECT_STATUSES, type ProjectStatus } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { ProjectIcon, ProjectStatusIcon, updateProject } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { formatPlanned } from "../../components/planned-date-picker.tsx";
import type { ProjectRow } from "../model/rows.ts";
import { dueText, Health, ProgressBar } from "./bits.tsx";

const ignore = () => {};

export function BoardView({
  rows,
  hideClosed,
  canEdit,
  workspaceKey,
  onCreate,
}: {
  rows: ProjectRow[];
  hideClosed: boolean;
  canEdit: boolean;
  workspaceKey: string;
  onCreate?: () => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<ProjectStatus | null>(null);
  const statuses = PROJECT_STATUSES.filter(
    (s) => !hideClosed || (s.id !== "completed" && s.id !== "canceled"),
  );

  const drop = (status: ProjectStatus) => {
    const r = rows.find((x) => x.project.id === dragging);
    if (r && r.project.status !== status)
      void updateProject(r.project.workspaceId, r.project.id, { status }).catch(ignore);
    setDragging(null);
    setOver(null);
  };

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4 md:px-6">
      {statuses.map((s) => {
        const cards = rows.filter((r) => r.project.status === s.id);
        return (
          <section
            key={s.id}
            aria-label={s.label}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              if (over !== s.id) setOver(s.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(s.id);
            }}
            className={cn(
              "flex w-72 shrink-0 flex-col rounded-xl bg-muted/40 transition-colors",
              over === s.id && "bg-primary/5 ring-2 ring-primary/30",
            )}
          >
            <header className="flex h-10 shrink-0 items-center gap-2 px-3 text-[13px]">
              <ProjectStatusIcon status={s.id} />
              <span className="font-medium">{s.label}</span>
              <span className="text-muted-foreground tabular-nums">{cards.length}</span>
              {onCreate && s.id === "backlog" && (
                <button
                  type="button"
                  aria-label="New project"
                  onClick={onCreate}
                  className="ml-auto flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </header>
            <ul className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {cards.map((r) => (
                <li key={r.project.id}>
                  <BoardCard
                    row={r}
                    workspaceKey={workspaceKey}
                    draggable={canEdit}
                    dragging={dragging === r.project.id}
                    onDragStart={() => setDragging(r.project.id)}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function BoardCard({
  row: r,
  workspaceKey,
  draggable,
  dragging,
  onDragStart,
  onDragEnd,
}: {
  row: ProjectRow;
  workspaceKey: string;
  draggable: boolean;
  dragging: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const due = dueText(r);
  const target =
    r.project.targetDate && r.project.targetDateResolution
      ? formatPlanned({ date: r.project.targetDate, resolution: r.project.targetDateResolution })
      : null;
  return (
    <Link
      to="/$workspace/project/$projectId"
      params={{ workspace: workspaceKey, projectId: r.project.id }}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", r.project.name);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "flex flex-col gap-2.5 rounded-lg border bg-background p-3 text-[13px] shadow-xs outline-none transition-shadow hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/40",
        draggable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      <span className="flex min-w-0 items-start gap-2">
        <ProjectIcon project={r.project} className="mt-0.5" />
        <span className="line-clamp-2 font-medium">{r.project.name}</span>
      </span>
      {r.project.summary && (
        <span className="line-clamp-2 text-[12px] text-muted-foreground">{r.project.summary}</span>
      )}
      {r.stats.total > 0 && (
        <span className="flex items-center gap-2">
          <ProgressBar row={r} className="flex-1" />
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {r.stats.done}/{r.stats.total}
          </span>
        </span>
      )}
      <span className="flex items-center gap-2 text-[12px]">
        <Health health={r.health} className="text-[12px]" />
        <span className="ml-auto flex items-center gap-2">
          {target && (
            <span
              className={cn("text-muted-foreground", due?.late && "text-red-600 dark:text-red-400")}
              title={due?.text}
            >
              {target}
            </span>
          )}
          {r.lead && (
            <UserAvatar id={r.lead.id} name={r.lead.name} image={r.lead.image} className="size-5" />
          )}
        </span>
      </span>
    </Link>
  );
}
