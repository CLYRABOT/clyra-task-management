import {
  cycleName,
  cyclePhase,
  PRIORITIES,
  type SyncedCycle,
  type SyncedLabel,
  type SyncedProject,
  type SyncedUser,
} from "@clyra/domain";
import { Box, CalendarClock, Tag, Triangle, UserRound } from "lucide-react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { dueInfo } from "../lib/format.ts";
import { CycleIcon } from "./cycle-bits.tsx";
import { ProjectIcon } from "./project-bits.tsx";

/*
 * What the property chips of a new issue show (create dialog, sub-issue composer). The
 * trigger around each one, and its aria-label, stays with the form that owns the value.
 */

export function PriorityChipContent({ priority }: { priority: number }) {
  return (
    <>
      <PriorityIcon level={priority as 0} className="text-muted-foreground" />
      {priority === 0 ? "Priority" : PRIORITIES[priority]?.label}
    </>
  );
}

export function AssigneeChipContent({ assignee }: { assignee: SyncedUser | undefined }) {
  return (
    <>
      {assignee ? (
        <UserAvatar
          id={assignee.id}
          name={assignee.name}
          image={assignee.image}
          className="size-4"
        />
      ) : (
        <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      {assignee?.name ?? "Assignee"}
    </>
  );
}

function labelsSummary(labels: SyncedLabel[]) {
  if (labels.length === 0) return "Labels";
  if (labels.length === 1) return labels[0]?.name;
  return `${labels.length} labels`;
}

export function LabelsChipContent({ labels }: { labels: SyncedLabel[] }) {
  return (
    <>
      {labels.length > 0 ? (
        <span className="flex -space-x-0.5">
          {labels.map((l) => (
            <span
              key={l.id}
              aria-hidden="true"
              className="size-2 rounded-full ring-1 ring-background"
              style={{ backgroundColor: l.color }}
            />
          ))}
        </span>
      ) : (
        <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      {labelsSummary(labels)}
    </>
  );
}

export function ProjectChipContent({
  project,
  truncate = false,
}: {
  project: SyncedProject | undefined;
  /** Wrap the name so a long one truncates inside a narrow chip. */
  truncate?: boolean;
}) {
  const name = project?.name ?? "Project";
  return (
    <>
      {project ? (
        <ProjectIcon project={project} className="size-3.5" />
      ) : (
        <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      {truncate ? <span className="truncate">{name}</span> : name}
    </>
  );
}

export function CycleChipContent({
  cycle,
  today,
}: {
  cycle: SyncedCycle | undefined;
  today: string;
}) {
  return (
    <>
      <CycleIcon phase={cycle ? cyclePhase(cycle, today) : "none"} />
      {cycle ? cycleName(cycle) : "Cycle"}
    </>
  );
}

export function EstimateChipContent({ estimate }: { estimate: number | null }) {
  return (
    <>
      <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />
      {estimate === null ? "Estimate" : `${estimate} pts`}
    </>
  );
}

export function DueDateChipContent({ dueDate }: { dueDate: string | null }) {
  return (
    <>
      <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
      {dueDate ? dueInfo(dueDate).label : "Due date"}
    </>
  );
}
