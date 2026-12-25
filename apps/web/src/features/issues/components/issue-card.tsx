import { issueIdentifier, PRIORITIES, type SyncedIssue } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Diamond, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { DisplayProperty } from "../lib/display.ts";
import { relativeTime, shortDate } from "../lib/format.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { useDisplay } from "../ui-store.ts";
import { DueDate, Estimate, LabelChip, StateIcon } from "./bits.tsx";
import { CycleIcon } from "./cycle-bits.tsx";
import { ProjectIcon } from "./project-bits.tsx";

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

/** The chips both layouts show after the title, in Linear's order. */
function PropertyChips({
  issue,
  lookups,
  shown,
}: Props & { shown: (p: DisplayProperty) => boolean }) {
  const labels = lookups.labelsByIssue.get(issue.id) ?? [];
  const project = issue.projectId ? lookups.projects.get(issue.projectId) : undefined;
  const milestone = issue.milestoneId ? lookups.milestones.get(issue.milestoneId) : undefined;
  const cycle = issue.cycleId ? lookups.cycles.get(issue.cycleId) : undefined;
  return (
    <>
      {shown("labels") && labels.map((l) => <LabelChip key={l.id} label={l} />)}
      {shown("project") && project && (
        <Chip title={`Project: ${project.name}`}>
          <ProjectIcon project={project} className="size-3 text-[11px]" />
          <span className="truncate">{project.name}</span>
        </Chip>
      )}
      {shown("milestone") && milestone && (
        <Chip title={`Milestone: ${milestone.name}`}>
          <Diamond className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{milestone.name}</span>
        </Chip>
      )}
      {shown("cycle") && cycle && (
        <Chip title={`Cycle: ${cycle.name ?? `Cycle ${cycle.number}`}`}>
          <CycleIcon phase={cycle.completedAt ? "past" : "current"} className="size-3" />
          <span className="truncate">{cycle.name ?? `Cycle ${cycle.number}`}</span>
        </Chip>
      )}
      {shown("dueDate") && issue.dueDate && (
        <DueDate dueDate={issue.dueDate} done={isDone(issue)} />
      )}
      {shown("estimate") && issue.estimate !== null && <Estimate value={issue.estimate} />}
    </>
  );
}

function priorityLabel(issue: SyncedIssue) {
  return `Priority: ${PRIORITIES[issue.priority]?.label ?? "No priority"}`;
}

/** Board card. Draggable between columns (native HTML5 drag and drop). */
export function IssueCard({ issue, lookups, workspaceKey }: Props) {
  const shown = useShown();
  const team = lookups.teams.get(issue.teamId);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const state = lookups.states.get(issue.stateId);
  const states = lookups.statesByTeam.get(issue.teamId) ?? [];
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;
  const chips = (
    <PropertyChips issue={issue} lookups={lookups} workspaceKey={workspaceKey} shown={shown} />
  );

  const dated = shown("created") || shown("updated");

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
      // Lighter than its column in both themes, so the card reads as lifted off the board.
      className="group/card flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background px-3 pt-2.5 pb-3 shadow-xs transition-[background-color,border-color,box-shadow] outline-none hover:border-border hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing dark:bg-accent/45 dark:hover:bg-accent/60"
    >
      {(shown("id") || shown("assignee")) && (
        <div className="flex h-5 items-center gap-2">
          {shown("id") && (
            <span className="text-[12px] text-muted-foreground tabular-nums">{identifier}</span>
          )}
          {shown("assignee") && (
            <span className="ml-auto flex shrink-0">
              {assignee ? (
                <UserAvatar
                  id={assignee.id}
                  name={assignee.name}
                  image={assignee.image}
                  className="size-5"
                />
              ) : (
                <span
                  title="No assignee"
                  className="flex size-5 items-center justify-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground"
                >
                  <UserRound className="size-3" aria-hidden="true" />
                </span>
              )}
            </span>
          )}
        </div>
      )}
      <div className="flex items-start gap-2">
        {shown("status") && <StateIcon state={state} states={states} className="mt-[3px]" />}
        <p
          className={cn(
            "line-clamp-2 text-[13px] leading-5 font-medium text-foreground",
            issue.canceledAt && "text-muted-foreground line-through",
          )}
        >
          {issue.title}
        </p>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 empty:hidden">
        {shown("priority") && (
          <span
            title={priorityLabel(issue)}
            className="inline-flex h-5 w-6 shrink-0 items-center justify-center rounded-md border bg-background/60"
          >
            <PriorityIcon level={issue.priority} className="size-3 text-muted-foreground" />
          </span>
        )}
        {chips}
      </div>
      {dated && (
        <p className="mt-0.5 text-[12px] text-muted-foreground">
          {shown("created") && <span>Created {shortDate(issue.createdAt)}</span>}
          {shown("created") && shown("updated") && " · "}
          {shown("updated") && <span>Updated {relativeTime(issue.updatedAt)}</span>}
        </p>
      )}
    </Link>
  );
}

/** List row: one dense line per issue. */
export function IssueRow({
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
  const state = lookups.states.get(issue.stateId);
  const states = lookups.statesByTeam.get(issue.teamId) ?? [];
  const assignee = issue.assigneeId ? lookups.users.get(issue.assigneeId) : undefined;
  const creator = issue.creatorId ? lookups.users.get(issue.creatorId) : undefined;

  return (
    <Link
      to="/$workspace/issue/$identifier"
      params={{ workspace: workspaceKey, identifier }}
      aria-label={`${identifier} ${issue.title}`}
      data-testid="issue-row"
      className={cn(
        "group flex h-10 items-center gap-2.5 px-4 text-[13px] outline-none hover:bg-subtle focus-visible:bg-subtle md:px-5",
        indent && "md:pl-8",
      )}
    >
      {shown("priority") && (
        <span title={priorityLabel(issue)} className="flex shrink-0">
          <PriorityIcon level={issue.priority} className="text-muted-foreground" />
        </span>
      )}
      {shown("id") && (
        <span className="w-14 shrink-0 text-[12px] text-muted-foreground tabular-nums">
          {identifier}
        </span>
      )}
      {shown("status") && <StateIcon state={state} states={states} />}
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-medium",
          issue.canceledAt && "text-muted-foreground line-through",
        )}
      >
        {issue.title}
      </span>
      <span className="hidden min-w-0 shrink items-center justify-end gap-1 overflow-hidden lg:flex">
        <PropertyChips issue={issue} lookups={lookups} workspaceKey={workspaceKey} shown={shown} />
      </span>
      {shown("creator") && creator && (
        <span title={`Created by ${creator.name}`} className="hidden shrink-0 sm:flex">
          <UserAvatar
            id={creator.id}
            name={creator.name}
            image={creator.image}
            className="size-4"
          />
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
      {shown("created") && (
        <span
          className="hidden w-14 shrink-0 text-right text-[12px] text-muted-foreground md:inline"
          title={`Created ${relativeTime(issue.createdAt)}`}
        >
          {shortDate(issue.createdAt)}
        </span>
      )}
      {shown("updated") && (
        <span
          className="hidden w-14 shrink-0 text-right text-[12px] text-muted-foreground md:inline"
          title={`Updated ${relativeTime(issue.updatedAt)}`}
        >
          {relativeTime(issue.updatedAt)}
        </span>
      )}
    </Link>
  );
}
