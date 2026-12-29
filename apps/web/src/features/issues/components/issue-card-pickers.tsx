/**
 * Properties a board card or list row edits in place: each one is a small trigger over the card's
 * link that opens the same picker the issue page uses. The card stays a link everywhere else.
 *
 * A cell draws its button and nothing else until someone reaches for it (pointer over, focus or a
 * click): only then does it mount the picker and read the picker's options. A list mounts dozens of
 * rows with several cells each on every view switch, and a picker per cell (popover, tooltip,
 * options, store reads) made that the slowest part of opening a view (plan 08, CE1/CE2).
 */
import { PRIORITIES, type SyncedIssue, type SyncedLabel, type SyncedUser } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { UserRound } from "lucide-react";
import {
  type ComponentProps,
  forwardRef,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useAssignableUsers, useLabels, useWorkflowStates } from "../data/hooks.ts";
import { setIssueLabels, updateIssue } from "../data/mutations.ts";
import { useProjects } from "../data/project-hooks.ts";
import { DueDate, Estimate, LabelChip, StateIcon } from "./bits.tsx";
import {
  AssigneePicker,
  DueDatePicker,
  EstimatePicker,
  LabelsPicker,
  PriorityPicker,
  ProjectPicker,
  StatusPicker,
} from "./pickers.tsx";
import { ProjectIcon } from "./project-bits.tsx";

const update = (issue: SyncedIssue, patch: Parameters<typeof updateIssue>[2]) =>
  void updateIssue(issue.workspaceId, issue.id, patch);

/**
 * A trigger that sits above the card's stretched link: it takes the pointer (the rest of the card
 * lets it through to the link) and never starts a drag of the card.
 */
export const CellButton = forwardRef<HTMLButtonElement, ComponentProps<"button">>(
  function CellButton({ className, children, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        className={cn(
          "pointer-events-auto relative z-10 inline-flex shrink-0 items-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent",
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);

/**
 * Shows `cell` (a CellButton) as it is, and wraps it in `picker` from the first sign of intent. A
 * click that lands before the picker is there is replayed on its trigger, and focus moves to it, so
 * pointer, touch and keyboard users all open the picker with the same single action.
 */
export function OnIntent({
  cell,
  picker,
}: {
  cell: ReactElement;
  picker: (cell: ReactElement) => ReactElement;
}) {
  const [armed, setArmed] = useState(false);
  const pending = useRef<"focus" | "click" | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!armed || !pending.current) return;
    const trigger =
      box.current?.querySelector<HTMLElement>("[data-slot=picker-trigger]") ??
      box.current?.querySelector<HTMLElement>("button");
    if (pending.current === "click") trigger?.click();
    else trigger?.focus();
    pending.current = null;
  }, [armed]);
  const arm = (why: "focus" | "click" | null) => {
    if (armed) return;
    pending.current = why;
    setArmed(true);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a layout-less wrapper that only listens; the button inside is the control
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users arm it through focus, before any key
    <span
      ref={box}
      className="contents"
      onPointerOver={armed ? undefined : () => arm(null)}
      onFocus={armed ? undefined : () => arm("focus")}
      onClick={armed ? undefined : () => arm("click")}
    >
      {armed ? picker(cell) : cell}
    </span>
  );
}

export function StatusCell({ issue, className }: { issue: SyncedIssue; className?: string }) {
  const states = useWorkflowStates(issue.teamId);
  const state = states.find((s) => s.id === issue.stateId);
  return (
    <OnIntent
      cell={
        <CellButton
          aria-label={`Status: ${state?.name ?? "None"}`}
          className={cn("p-0.5", className)}
        >
          <StateIcon state={state} states={states} />
        </CellButton>
      }
      picker={(cell) => (
        <StatusPicker
          states={states}
          value={issue.stateId}
          onChange={(stateId) => update(issue, { stateId })}
        >
          {cell}
        </StatusPicker>
      )}
    />
  );
}

export function PriorityCell({
  issue,
  className,
  children,
}: {
  issue: SyncedIssue;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <OnIntent
      cell={
        <CellButton
          aria-label={`Priority: ${PRIORITIES[issue.priority]?.label ?? "No priority"}`}
          className={className}
        >
          {children ?? (
            <PriorityIcon level={issue.priority} className="size-3 text-muted-foreground" />
          )}
        </CellButton>
      }
      picker={(cell) => (
        <PriorityPicker value={issue.priority} onChange={(priority) => update(issue, { priority })}>
          {cell}
        </PriorityPicker>
      )}
    />
  );
}

export function AssigneeCell({
  issue,
  assignee,
  size = "size-5",
  emptyClassName,
}: {
  issue: SyncedIssue;
  assignee: SyncedUser | undefined;
  size?: string;
  emptyClassName?: string;
}) {
  return (
    <OnIntent
      cell={
        <CellButton
          aria-label={assignee ? `Assignee: ${assignee.name}` : "Assign"}
          className="rounded-full hover:bg-transparent data-[state=open]:bg-transparent"
        >
          {assignee ? (
            <UserAvatar
              id={assignee.id}
              name={assignee.name}
              image={assignee.image}
              className={cn(size, "transition-shadow hover:ring-2 hover:ring-ring/40")}
            />
          ) : (
            <span
              className={cn(
                "flex items-center justify-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground hover:border-foreground/60 hover:text-foreground",
                size,
                emptyClassName,
              )}
            >
              <UserRound className="size-3" aria-hidden="true" />
            </span>
          )}
        </CellButton>
      }
      picker={(cell) => <AssigneeCellPicker issue={issue}>{cell}</AssigneeCellPicker>}
    />
  );
}

function AssigneeCellPicker({ issue, children }: { issue: SyncedIssue; children: ReactElement }) {
  const users = useAssignableUsers(issue.workspaceId, issue.teamId);
  return (
    <AssigneePicker
      users={users}
      value={issue.assigneeId}
      onChange={(assigneeId) => update(issue, { assigneeId })}
    >
      {children}
    </AssigneePicker>
  );
}

/** The issue's label chips as one trigger: clicking any of them opens the labels picker. */
export function LabelsCell({ issue, labels }: { issue: SyncedIssue; labels: SyncedLabel[] }) {
  if (labels.length === 0) return null;
  return (
    <OnIntent
      cell={
        <CellButton
          aria-label={`Labels: ${labels.map((l) => l.name).join(", ")}`}
          className="max-w-full flex-wrap gap-1 rounded-full hover:bg-transparent data-[state=open]:bg-transparent [&>*]:hover:border-foreground/30"
        >
          {labels.map((l) => (
            <LabelChip key={l.id} label={l} />
          ))}
        </CellButton>
      }
      picker={(cell) => (
        <LabelsCellPicker issue={issue} labels={labels}>
          {cell}
        </LabelsCellPicker>
      )}
    />
  );
}

function LabelsCellPicker({
  issue,
  labels,
  children,
}: {
  issue: SyncedIssue;
  labels: SyncedLabel[];
  children: ReactElement;
}) {
  const all = useLabels(issue.workspaceId);
  return (
    <LabelsPicker
      labels={all.filter((l) => !l.teamId || l.teamId === issue.teamId)}
      value={labels.map((l) => l.id)}
      onChange={(ids) => void setIssueLabels(issue.workspaceId, issue.id, ids)}
    >
      {children}
    </LabelsPicker>
  );
}

export function ProjectCell({
  issue,
  chipClassName,
}: {
  issue: SyncedIssue;
  chipClassName: string;
}) {
  const projects = useProjects(issue.workspaceId);
  const project = projects.find((p) => p.id === issue.projectId);
  if (!project) return null;
  return (
    <OnIntent
      cell={
        <CellButton
          aria-label={`Project: ${project.name}`}
          className={cn(chipClassName, "hover:border-foreground/30 hover:bg-background")}
        >
          <ProjectIcon project={project} className="size-3 text-[11px]" />
          <span className="truncate">{project.name}</span>
        </CellButton>
      }
      picker={(cell) => (
        <ProjectPicker
          projects={projects.filter((p) => p.teamIds.includes(issue.teamId))}
          value={issue.projectId}
          onChange={(projectId) => update(issue, { projectId })}
        >
          {cell}
        </ProjectPicker>
      )}
    />
  );
}

export function EstimateCell({ issue }: { issue: SyncedIssue }) {
  if (issue.estimate === null) return null;
  return (
    <OnIntent
      cell={
        <CellButton aria-label={`Estimate: ${issue.estimate}`} className="rounded-full">
          <Estimate value={issue.estimate} />
        </CellButton>
      }
      picker={(cell) => (
        <EstimatePicker value={issue.estimate} onChange={(estimate) => update(issue, { estimate })}>
          {cell}
        </EstimatePicker>
      )}
    />
  );
}

export function DueDateCell({ issue, done }: { issue: SyncedIssue; done: boolean }) {
  if (!issue.dueDate) return null;
  return (
    <OnIntent
      cell={
        <CellButton aria-label={`Due date: ${issue.dueDate}`} className="rounded-full">
          <DueDate dueDate={issue.dueDate} done={done} />
        </CellButton>
      }
      picker={(cell) => (
        <DueDatePicker value={issue.dueDate} onChange={(dueDate) => update(issue, { dueDate })}>
          {cell}
        </DueDatePicker>
      )}
    />
  );
}
