/**
 * An issue's SLA: the chip (gray while on track, orange at high risk, red once breached), the
 * picker that sets one by hand, and the cell boards and lists show. All of it hides while the
 * workspace has SLAs off, and for finished issues.
 */
import {
  SLA_DURATION_KEYS,
  SLA_DURATIONS,
  type SlaStatus,
  type SyncedIssue,
  slaDeadline,
  slaLabel,
  slaStatus,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Flame } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { updateIssue } from "../data/mutations.ts";
import { CellButton, OnIntent } from "./issue-card-pickers.tsx";
import { OptionPicker } from "./pickers.tsx";

/** The time, refreshed every minute, so "Breaches in 3h" counts down while the page is open. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Whether SLAs apply to this issue at all: switched on, and the issue still open. */
export function useSlaEnabled(issue?: SyncedIssue): boolean {
  const workspace = useCurrentWorkspace();
  if (!workspace.features.slas) return false;
  return !issue || (!issue.completedAt && !issue.canceledAt);
}

const TONE: Record<SlaStatus, string> = {
  ok: "text-muted-foreground",
  highRisk: "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-400",
  breached: "border-destructive/30 bg-destructive/5 text-destructive",
};

const STATUS_TEXT: Record<SlaStatus, string> = {
  ok: "On track",
  highRisk: "High risk",
  breached: "Breached",
};

export function SlaBadge({
  issue,
  compact = false,
  className,
}: {
  issue: SyncedIssue;
  /** Just the icon and distance ("3h"), for cards and rows. */
  compact?: boolean;
  className?: string;
}) {
  const now = useMinute();
  const status = slaStatus(issue, now);
  if (!status || !issue.slaBreachesAt) return null;
  const label = slaLabel(issue.slaBreachesAt, now);
  const when = new Date(issue.slaBreachesAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <span
      title={`SLA ${STATUS_TEXT[status].toLowerCase()}: ${label.toLowerCase()} (${when})`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border bg-background px-1.5 text-[11px] font-medium",
        TONE[status],
        className,
      )}
    >
      <Flame className="size-3" aria-hidden="true" />
      {compact ? label.replace(/^Breaches in |^Breached | ago$/g, "") : label}
    </span>
  );
}

/** Set an SLA by hand (it starts now) or remove it. Business days follow the work week. */
export function SlaPicker({ issue, children }: { issue: SyncedIssue; children: ReactElement }) {
  const workspace = useCurrentWorkspace();
  const set = (value: string) => {
    const slaBreachesAt =
      value === "none"
        ? null
        : slaDeadline(
            new Date(),
            value as (typeof SLA_DURATION_KEYS)[number],
            workspace.features.slaWorkWeek,
          ).toISOString();
    void updateIssue(issue.workspaceId, issue.id, { slaBreachesAt });
  };
  return (
    <OptionPicker
      label="Set SLA"
      tooltip="Set SLA"
      placeholder="Breaches in…"
      selected={[]}
      onSelect={set}
      options={[
        ...SLA_DURATION_KEYS.map((k) => ({
          value: k,
          label: `Breaches in ${SLA_DURATIONS[k].label}`,
          icon: <Flame className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        })),
        ...(issue.slaBreachesAt ? [{ value: "none", label: "Remove SLA" }] : []),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

/** The SLA on a board card or list row: the chip, which opens the picker. */
export function SlaCell({ issue }: { issue: SyncedIssue }) {
  const enabled = useSlaEnabled(issue);
  if (!enabled || !issue.slaBreachesAt) return null;
  return (
    <OnIntent
      cell={
        <CellButton aria-label="SLA" className="rounded-full">
          <SlaBadge issue={issue} compact />
        </CellButton>
      }
      picker={(cell) => <SlaPicker issue={issue}>{cell}</SlaPicker>}
    />
  );
}
