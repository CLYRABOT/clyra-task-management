import { issueIdentifier, type SyncedIssue, type SyncedUser } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Diamond } from "lucide-react";
import { memo, type ReactNode } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { DisplayProperty } from "../lib/display.ts";
import { relativeTime, shortDate } from "../lib/format.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { useDisplay } from "../ui-store.ts";
import { CycleIcon } from "./cycle-bits.tsx";
import {
  AssigneeCell,
  DueDateCell,
  EstimateCell,
  LabelsCell,
  PriorityCell,
  ProjectCell,
  StatusCell,
} from "./issue-card-pickers.tsx";
import { SlaCell } from "./sla.tsx";

export const ISSUE_DRAG_TYPE = "application/x-clyra-issue";

type Props = {
  issue: SyncedIssue;
  lookups: IssueLookups;
  workspaceKey: string;
};

function useShown(): (p: DisplayProperty) => boolean {
  const properties = useDisplay().properties;
  return (p) => properties.includes(p);
}

function isDone(issue: SyncedIssue) {
  return Boolean(issue.completedAt || issue.canceledAt);
}

const chipClass =
  "inline-flex h-5 max-w-40 shrink-0 items-center gap-1.5 rounded-full border bg-background px-2 text-[11px] font-medium text-foreground/80";

function Chip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span title={title} className={chipClass}>
      {children}
    </span>
  );
}

/**
 * The chips both layouts show after the title, in Linear's order. Labels, project, due date and
 * estimate open their pickers in place; milestone and cycle are read-only here.
 */
function PropertyChips({
  issue,
  lookups,
  shown,
}: Props & { shown: (p: DisplayProperty) => boolean }) {
  const labels = lookups.labelsByIssue.get(issue.id) ?? [];
  return (
    <>
      {shown("labels") && <LabelsCell issue={issue} labels={labels} />}
      {shown("project") && <ProjectCell issue={issue} chipClassName={chipClass} />}
      {shown("milestone") && <MilestoneChip issue={issue} lookups={lookups} />}
      {shown("cycle") && <CycleChip issue={issue} lookups={lookups} />}
      {shown("dueDate") && <DueDateCell issue={issue} done={isDone(issue)} />}
      {shown("sla") && <SlaCell issue={issue} />}
      {shown("estimate") && <EstimateCell issue={issue} />}
    </>
  );
}

function MilestoneChip({ issue, lookups }: { issue: SyncedIssue; lookups: IssueLookups }) {
  const milestone = issue.milestoneId ? lookups.milestones.get(issue.milestoneId) : undefined;
  if (!milestone) return null;
  return (
    <Chip title={`Milestone: ${milestone.name}`}>
      <Diamond className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate">{milestone.name}</span>
    </Chip>
  );
}

function CycleChip({ issue, lookups }: { issue: SyncedIssue; lookups: IssueLookups }) {
  const cycle = issue.cycleId ? lookups.cycles.get(issue.cycleId) : undefined;
  if (!cycle) return null;
  const name = cycle.name ?? `Cycle ${cycle.number}`;
  return (
    <Chip title={`Cycle: ${name}`}>
      <CycleIcon phase={cycle.completedAt ? "past" : "current"} className="size-3" />
      <span className="truncate">{name}</span>
    </Chip>
  );
}

/**
 * Board card. Draggable between columns (native HTML5 drag and drop). The link covers the whole
 * card underneath; the content lets the pointer through to it, except the property triggers,
 * which open their pickers in place (status, priority, assignee, labels, project…).
 */
// Memoised: a list re-renders on every store change, but a card only when its own issue (or the
// shared lookups) did. Rows keep their identity in the store until they change.
export const IssueCard = memo(function IssueCard({ issue, lookups, workspaceKey }: Props) {
  const shown = useShown();
  const team = lookups.teams.get(issue.teamId);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;
  const chips = (
    <PropertyChips issue={issue} lookups={lookups} workspaceKey={workspaceKey} shown={shown} />
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging is a pointer shortcut; the status picker on the card moves it by keyboard
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ISSUE_DRAG_TYPE, issue.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      data-testid="issue-card"
      // Lighter than its column in both themes, so the card reads as lifted off the board.
      className="group/card relative flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background px-3 pt-2.5 pb-3 shadow-xs transition-[background-color,border-color,box-shadow] hover:border-border hover:shadow-sm has-[>a:focus-visible]:ring-2 has-[>a:focus-visible]:ring-ring/50 active:cursor-grabbing dark:bg-accent/45 dark:hover:bg-accent/60"
    >
      <Link
        to="/$workspace/issue/$identifier"
        params={{ workspace: workspaceKey, identifier }}
        draggable={false}
        aria-label={`${identifier} ${issue.title}`}
        className="absolute inset-0 rounded-lg outline-none"
      />
      <CardTopLine issue={issue} identifier={identifier} assignee={assignee} shown={shown} />
      <div className="pointer-events-none flex items-start gap-2">
        {shown("status") && <StatusCell issue={issue} className="-m-0.5 mt-[1px]" />}
        <p
          className={cn(
            "line-clamp-2 text-[13px] leading-5 font-medium text-foreground",
            issue.canceledAt && "text-muted-foreground line-through",
          )}
        >
          {issue.title}
        </p>
      </div>
      <div className="pointer-events-none mt-1 flex flex-wrap items-center gap-1 empty:hidden">
        {shown("priority") && (
          <PriorityCell
            issue={issue}
            className="h-5 w-6 justify-center border bg-background/60 hover:border-foreground/30"
          />
        )}
        {chips}
      </div>
      <CardDates issue={issue} shown={shown} />
    </div>
  );
});

/** The card's identifier and assignee, above the title; absent when neither is shown. */
function CardTopLine({
  issue,
  identifier,
  assignee,
  shown,
}: {
  issue: SyncedIssue;
  identifier: string;
  assignee: SyncedUser | undefined;
  shown: (p: DisplayProperty) => boolean;
}) {
  if (!shown("id") && !shown("assignee")) return null;
  return (
    <div className="pointer-events-none flex h-5 items-center gap-2">
      {shown("id") && (
        <span className="text-[12px] text-muted-foreground tabular-nums">{identifier}</span>
      )}
      {shown("assignee") && (
        <span className="ml-auto flex shrink-0">
          <AssigneeCell issue={issue} assignee={assignee} />
        </span>
      )}
    </div>
  );
}

/** Created and updated dates at the bottom of the card; absent when neither is shown. */
function CardDates({
  issue,
  shown,
}: {
  issue: SyncedIssue;
  shown: (p: DisplayProperty) => boolean;
}) {
  if (!shown("created") && !shown("updated")) return null;
  return (
    <p className="pointer-events-none mt-0.5 text-[12px] text-muted-foreground">
      {shown("created") && <span>Created {shortDate(issue.createdAt)}</span>}
      {shown("created") && shown("updated") && " · "}
      {shown("updated") && <span>Updated {relativeTime(issue.updatedAt)}</span>}
    </p>
  );
}

/** List row: one dense line per issue. */
export const IssueRow = memo(function IssueRow({
  issue,
  lookups,
  workspaceKey,
  indent = false,
}: Props & {
  /** Under a sub-group header: a little more inset, as in Linear. */ indent?: boolean;
}) {
  const shown = useShown();
  const team = lookups.teams.get(issue.teamId);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;
  const creator = issue.creatorId ? lookups.users.get(issue.creatorId) : undefined;

  // The link covers the row underneath; the cells let the pointer through, except the triggers.
  return (
    <div
      data-testid="issue-row"
      className={cn(
        "group relative flex h-10 items-center gap-2.5 px-4 text-[13px] hover:bg-subtle has-[>a:focus-visible]:bg-subtle md:px-5",
        indent && "md:pl-8",
      )}
    >
      <Link
        to="/$workspace/issue/$identifier"
        params={{ workspace: workspaceKey, identifier }}
        aria-label={`${identifier} ${issue.title}`}
        className="absolute inset-0 outline-none"
      />
      {shown("priority") && (
        <PriorityCell issue={issue} className="size-6 justify-center">
          <PriorityIcon level={issue.priority} className="text-muted-foreground" />
        </PriorityCell>
      )}
      {shown("id") && (
        <span className="pointer-events-none min-w-[4.5rem] shrink-0 whitespace-nowrap text-[12px] text-muted-foreground tabular-nums">
          {identifier}
        </span>
      )}
      {shown("status") && <StatusCell issue={issue} className="-mx-0.5" />}
      <span
        className={cn(
          "pointer-events-none min-w-0 flex-1 truncate font-medium",
          issue.canceledAt && "text-muted-foreground line-through",
        )}
      >
        {issue.title}
      </span>
      <span className="pointer-events-none hidden min-w-0 shrink items-center justify-end gap-1 overflow-hidden lg:flex">
        <PropertyChips issue={issue} lookups={lookups} workspaceKey={workspaceKey} shown={shown} />
      </span>
      {shown("creator") && creator && (
        <span
          title={`Created by ${creator.name}`}
          className="pointer-events-none hidden shrink-0 sm:flex"
        >
          <UserAvatar
            id={creator.id}
            name={creator.name}
            image={creator.image}
            className="size-4"
          />
        </span>
      )}
      {shown("assignee") && (
        <span className="pointer-events-none flex w-5 shrink-0 justify-end">
          <AssigneeCell issue={issue} assignee={assignee} />
        </span>
      )}
      {shown("created") && (
        <span
          className="pointer-events-none hidden w-14 shrink-0 text-right text-[12px] text-muted-foreground md:inline"
          title={`Created ${relativeTime(issue.createdAt)}`}
        >
          {shortDate(issue.createdAt)}
        </span>
      )}
      {shown("updated") && (
        <span
          className="pointer-events-none hidden w-14 shrink-0 text-right text-[12px] text-muted-foreground md:inline"
          title={`Updated ${relativeTime(issue.updatedAt)}`}
        >
          {relativeTime(issue.updatedAt)}
        </span>
      )}
    </div>
  );
});
