import type { SyncedLabel, SyncedTeam, SyncedWorkflowState } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { CalendarClock, Triangle } from "lucide-react";
import type { ComponentProps } from "react";
import { WorkflowStateIcon } from "#/shared/components/status-icon.tsx";
import { dueInfo } from "../lib/format.ts";
import { stateProgress } from "../lib/view.ts";
import { PROJECT_ICONS } from "./project-bits.tsx";

/**
 * Team avatar: an icon from the app's set (`icon:<name>`) drawn in the team colour, else a coloured
 * square with an emoji or the key's first letter (team colours are data).
 */
export function TeamIcon({
  team,
  className,
}: {
  team: Pick<SyncedTeam, "key" | "color" | "icon">;
  className?: string;
}) {
  const Icon = team.icon?.startsWith("icon:") ? PROJECT_ICONS[team.icon.slice(5)] : undefined;
  if (Icon)
    return (
      <Icon
        aria-hidden="true"
        className={cn("size-4 shrink-0", className)}
        style={{ color: team.color ?? "var(--primary)" }}
      />
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-bold text-white",
        className,
      )}
      style={{ backgroundColor: team.color ?? "var(--primary)" }}
    >
      {team.icon ?? team.key.slice(0, 1)}
    </span>
  );
}

export function StateIcon({
  state,
  states,
  className,
}: {
  state: SyncedWorkflowState | undefined;
  states: SyncedWorkflowState[];
  className?: string;
}) {
  if (!state) return <span className={cn("size-3.5 shrink-0", className)} />;
  return (
    <WorkflowStateIcon
      type={state.type}
      color={state.color}
      progress={stateProgress(state, states)}
      className={className}
    />
  );
}

export function LabelChip({ label, className }: { label: SyncedLabel; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-32 shrink-0 items-center gap-1.5 rounded-full border bg-background px-2 text-[11px] font-medium text-foreground/80",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: label.color }}
      />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

export function DueDate({
  dueDate,
  done,
  className,
}: {
  dueDate: string;
  /** Completed/canceled issues aren't late. */
  done?: boolean;
  className?: string;
}) {
  const { label, state } = dueInfo(dueDate);
  return (
    <span
      title={`Due ${dueDate}`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border bg-background px-1.5 text-[11px] font-medium text-muted-foreground",
        !done && state === "overdue" && "border-destructive/30 bg-destructive/5 text-destructive",
        !done && state === "today" && "border-amber-500/30 bg-amber-500/10 text-amber-700",
        className,
      )}
    >
      <CalendarClock className="size-3" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Estimate({ value, className }: { value: number; className?: string }) {
  return (
    <span
      title={`Estimate: ${value} points`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border bg-background px-1.5 text-[11px] font-medium text-muted-foreground",
        className,
      )}
    >
      <Triangle className="size-2.5" aria-hidden="true" />
      {value}
    </span>
  );
}

/** A property chip in create dialogs: opens a picker, shows the current value. */
export function Pill({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 max-w-48 items-center gap-1.5 truncate rounded-md border bg-background px-2 text-[12px] font-medium text-foreground/80 shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
