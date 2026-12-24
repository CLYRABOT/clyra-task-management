import { issueIdentifier, type SyncedIssue } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { relativeTime, shortDate } from "../lib/format.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { type DisplayProperty, useIssuesUi } from "../ui-store.ts";
import { DueDate, Estimate, LabelChip, StateIcon } from "./bits.tsx";

export const ISSUE_DRAG_TYPE = "application/x-clyra-issue";

type Props = {
  issue: SyncedIssue;
  lookups: IssueLookups;
  workspaceKey: string;
};

function useShown(): (p: DisplayProperty) => boolean {
  const properties = useIssuesUi((s) => s.properties);
  return (p) => properties.includes(p);
}

function isDone(issue: SyncedIssue) {
  return Boolean(issue.completedAt || issue.canceledAt);
}

/** Board card. Draggable between columns (native HTML5 drag and drop). */
export function IssueCard({ issue, lookups, workspaceKey }: Props) {
  const shown = useShown();
  const team = lookups.teams.get(issue.teamId);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const labels = lookups.labelsByIssue.get(issue.id) ?? [];
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;
  const hasMeta =
    (shown("labels") && labels.length > 0) ||
    (shown("dueDate") && issue.dueDate) ||
    (shown("estimate") && issue.estimate !== null) ||
    (shown("assignee") && assignee);

  return (
    <Link
      to="/$workspace/issue/$identifier"
      params={{ workspace: workspaceKey, identifier }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ISSUE_DRAG_TYPE, issue.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      aria-label={`${identifier} ${issue.title}`}
      data-testid="issue-card"
      className="group flex flex-col gap-2 rounded-lg border bg-background p-3 shadow-xs transition-[box-shadow,border-color] outline-none hover:border-foreground/15 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
          {identifier}
        </span>
        <span
          title={`Priority: ${["No priority", "Urgent", "High", "Medium", "Low"][issue.priority]}`}
        >
          <PriorityIcon level={issue.priority} />
        </span>
      </div>
      <p
        className={cn(
          "line-clamp-2 text-[13px] leading-snug font-medium text-foreground",
          issue.canceledAt && "text-muted-foreground line-through",
        )}
      >
        {issue.title}
      </p>
      {hasMeta && (
        <div className="flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {shown("labels") && labels.map((l) => <LabelChip key={l.id} label={l} />)}
            {shown("dueDate") && issue.dueDate && (
              <DueDate dueDate={issue.dueDate} done={isDone(issue)} />
            )}
            {shown("estimate") && issue.estimate !== null && <Estimate value={issue.estimate} />}
          </div>
          {shown("assignee") && assignee && (
            <UserAvatar
              id={assignee.id}
              name={assignee.name}
              image={assignee.image}
              className="self-end"
            />
          )}
        </div>
      )}
    </Link>
  );
}

/** List row: one dense line per issue. */
export function IssueRow({ issue, lookups, workspaceKey }: Props) {
  const shown = useShown();
  const team = lookups.teams.get(issue.teamId);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const state = lookups.states.get(issue.stateId);
  const states = lookups.statesByTeam.get(issue.teamId) ?? [];
  const labels = lookups.labelsByIssue.get(issue.id) ?? [];
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;

  return (
    <Link
      to="/$workspace/issue/$identifier"
      params={{ workspace: workspaceKey, identifier }}
      aria-label={`${identifier} ${issue.title}`}
      data-testid="issue-row"
      className="group flex h-10 items-center gap-2.5 border-b border-border/60 px-4 text-[13px] outline-none hover:bg-subtle focus-visible:bg-subtle md:px-5"
    >
      <PriorityIcon level={issue.priority} className="text-muted-foreground" />
      <span className="w-14 shrink-0 text-[12px] text-muted-foreground tabular-nums">
        {identifier}
      </span>
      <StateIcon state={state} states={states} />
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-medium",
          issue.canceledAt && "text-muted-foreground line-through",
        )}
      >
        {issue.title}
      </span>
      <span className="hidden shrink-0 items-center gap-1 lg:flex">
        {shown("labels") && labels.map((l) => <LabelChip key={l.id} label={l} />)}
      </span>
      {shown("dueDate") && issue.dueDate && (
        <DueDate dueDate={issue.dueDate} done={isDone(issue)} className="hidden sm:inline-flex" />
      )}
      {shown("estimate") && issue.estimate !== null && (
        <Estimate value={issue.estimate} className="hidden sm:inline-flex" />
      )}
      {shown("created") && (
        <span
          className="hidden w-14 shrink-0 text-right text-[12px] text-muted-foreground md:inline"
          title={`Created ${relativeTime(issue.createdAt)}`}
        >
          {shortDate(issue.createdAt)}
        </span>
      )}
      {shown("assignee") && (
        <span className="flex w-5 shrink-0 justify-end">
          {assignee ? (
            <UserAvatar id={assignee.id} name={assignee.name} image={assignee.image} />
          ) : (
            <span
              aria-hidden="true"
              className="size-5 rounded-full border border-dashed border-muted-foreground/40"
            />
          )}
        </span>
      )}
    </Link>
  );
}
