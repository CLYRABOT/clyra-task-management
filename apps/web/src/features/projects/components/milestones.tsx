/** A project's milestones: progress per milestone, inline edit, delete and drag-to-reorder. */
import type { SyncedMilestone, SyncedProject } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { ArrowDown, ArrowUp, Ellipsis, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  createMilestone,
  deleteMilestone,
  type ProgressCounts,
  updateMilestone,
  useMilestones,
} from "#/features/issues/index.ts";
import { MilestoneComposer } from "./milestone-composer.tsx";
import { formatPlanned } from "./planned-date-picker.tsx";

const ignore = () => {};
const ratio = (p: ProgressCounts | undefined) => (p?.scope ? p.completed / p.scope : 0);

/** The sort order that puts a milestone at `index` among the others. */
function orderAt(others: SyncedMilestone[], index: number): number {
  const prev = others[index - 1];
  const next = others[index];
  if (prev && next) return (prev.sortOrder + next.sortOrder) / 2;
  if (next) return next.sortOrder - 1;
  return (prev?.sortOrder ?? 0) + 1;
}

/** The diamond fills as the milestone's issues get done; the next open one is highlighted. */
export function MilestoneIcon({
  progress,
  current,
  className,
}: {
  progress: number;
  current?: boolean;
  className?: string;
}) {
  const done = progress >= 1;
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0",
        done ? "text-violet-500" : current ? "text-amber-500" : "text-muted-foreground",
        className,
      )}
    >
      <defs>
        <clipPath id="ms-clip">
          <path d="M7 1.2 12.8 7 7 12.8 1.2 7Z" />
        </clipPath>
      </defs>
      <path
        d="M7 1.2 12.8 7 7 12.8 1.2 7Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {progress > 0 && (
        <rect
          x="0"
          y={14 - 14 * Math.min(progress, 1)}
          width="14"
          height="14"
          fill="currentColor"
          clipPath="url(#ms-clip)"
        />
      )}
    </svg>
  );
}

/** Index of the first milestone not yet complete: the team's current focus. */
export function currentMilestone(
  milestones: SyncedMilestone[],
  byMilestone: Map<string, ProgressCounts>,
) {
  return milestones.findIndex((m) => ratio(byMilestone.get(m.id)) < 1);
}

export function MilestoneList({
  project,
  canEdit,
  byMilestone,
}: {
  project: SyncedProject;
  canEdit: boolean;
  byMilestone: Map<string, ProgressCounts>;
}) {
  const ws = project.workspaceId;
  const milestones = useMilestones(project.id);
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const current = currentMilestone(milestones, byMilestone);

  const move = (id: string, index: number) => {
    const others = milestones.filter((m) => m.id !== id);
    void updateMilestone(ws, id, { sortOrder: orderAt(others, index) }).catch(ignore);
  };

  return (
    <section aria-labelledby="milestones-heading" className="mt-10">
      <div className="mb-2 flex items-center gap-2">
        <h2 id="milestones-heading" className="text-[13px] font-semibold">
          Milestones
        </h2>
        {milestones.length > 0 && (
          <span className="text-[12px] text-muted-foreground tabular-nums">
            {milestones.length}
          </span>
        )}
      </div>
      {milestones.length > 0 && (
        <ul
          className="overflow-hidden rounded-lg border"
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
          }}
        >
          {milestones.map((m, i) => {
            const p = byMilestone.get(m.id);
            const r = ratio(p);
            if (editing === m.id)
              return (
                <li key={m.id} className="border-b last:border-b-0">
                  <MilestoneComposer
                    className="border-t-0"
                    initial={{
                      id: m.id,
                      name: m.name,
                      description: m.description,
                      targetDate:
                        m.targetDate && m.targetDateResolution
                          ? { date: m.targetDate, resolution: m.targetDateResolution }
                          : null,
                    }}
                    onCancel={() => setEditing(null)}
                    onAdd={(next) => {
                      setEditing(null);
                      void updateMilestone(ws, m.id, {
                        name: next.name,
                        description: next.description ?? null,
                        targetDate: next.targetDate ?? null,
                      }).catch(ignore);
                    }}
                  />
                </li>
              );
            return (
              <li
                key={m.id}
                draggable={canEdit}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  setDragging(m.id);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setOver(e.clientY < rect.top + rect.height / 2 ? i : i + 1);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging && over !== null) {
                    const from = milestones.findIndex((x) => x.id === dragging);
                    const to = over > from ? over - 1 : over;
                    if (to !== from) move(dragging, to);
                  }
                  setDragging(null);
                  setOver(null);
                }}
                className={cn(
                  "group relative flex items-start gap-2 border-b px-3 py-2.5 last:border-b-0",
                  dragging === m.id && "opacity-50",
                  over === i &&
                    "before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:bg-primary",
                  over === i + 1 &&
                    i === milestones.length - 1 &&
                    "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-primary",
                )}
              >
                {canEdit && (
                  <GripVertical
                    className="mt-0.5 -ml-1.5 size-3.5 shrink-0 cursor-grab text-muted-foreground/50 opacity-0 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                )}
                <MilestoneIcon progress={r} current={i === current} className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px]">
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                      {Math.round(r * 100)}% of {p?.scope ?? 0}
                    </span>
                  </div>
                  {m.description && (
                    <p className="mt-0.5 text-[12px] text-muted-foreground">{m.description}</p>
                  )}
                </div>
                <span className="shrink-0 pt-px text-[12px] text-muted-foreground">
                  {m.targetDate && m.targetDateResolution
                    ? formatPlanned({ date: m.targetDate, resolution: m.targetDateResolution })
                    : ""}
                </span>
                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="-my-0.5 size-6 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                        aria-label={`Milestone actions: ${m.name}`}
                      >
                        <Ellipsis className="size-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem className="text-[13px]" onSelect={() => setEditing(m.id)}>
                        <Pencil aria-hidden="true" /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-[13px]"
                        disabled={i === 0}
                        onSelect={() => move(m.id, i - 1)}
                      >
                        <ArrowUp aria-hidden="true" /> Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-[13px]"
                        disabled={i === milestones.length - 1}
                        onSelect={() => move(m.id, i + 1)}
                      >
                        <ArrowDown aria-hidden="true" /> Move down
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        className="text-[13px]"
                        onSelect={() =>
                          void deleteMilestone(ws, m.id).then(
                            () => toast(`Deleted milestone ${m.name}`),
                            ignore,
                          )
                        }
                      >
                        <Trash2 aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {composing && (
        <div className="mt-2 overflow-hidden rounded-lg border">
          <MilestoneComposer
            className="border-t-0"
            onCancel={() => setComposing(false)}
            onAdd={(m) => void createMilestone(ws, project.id, m).catch(ignore)}
          />
        </div>
      )}
      {canEdit && !composing && (
        <button
          type="button"
          onClick={() => setComposing(true)}
          className="mt-2 flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-3.5" aria-hidden="true" /> Milestone
        </button>
      )}
    </section>
  );
}
