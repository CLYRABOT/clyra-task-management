import { issueIdentifier, type SyncedIssue, type SyncedWorkflowState } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Box, ChevronRight, Plus } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { PriorityIcon, WorkflowStateIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { updateIssue } from "../data/mutations.ts";
import {
  type GroupContext,
  type Grouping,
  groupIssues,
  type IssueGroup,
  patchForGroup,
} from "../lib/display.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { type CreateIssueDefaults, openCreateIssue, useDisplay } from "../ui-store.ts";
import { StateIcon } from "./bits.tsx";
import { CycleIcon } from "./cycle-bits.tsx";
import { FindBar, useFindFiltered } from "./find-in-view.tsx";
import { ISSUE_DRAG_TYPE, IssueCard, IssueRow } from "./issue-card.tsx";
import { ProjectIcon } from "./project-bits.tsx";

type ViewProps = {
  /** Already filtered and sorted. */
  issues: SyncedIssue[];
  /** The team's states in column order. Absent across teams, where status groups by type. */
  teamStates?: SyncedWorkflowState[];
  lookups: IssueLookups;
  workspaceKey: string;
  workspaceId: string;
  teamId?: string;
};

function contextOf(lookups: IssueLookups, teamStates?: SyncedWorkflowState[]): GroupContext {
  return { ...lookups, teamStates };
}

/** Status needs one team's workflow; across teams it falls back to the state's type. */
function effective(g: Grouping, teamStates?: SyncedWorkflowState[]): Grouping {
  return g === "status" && !teamStates ? "statusType" : g;
}

/** What "+" in a group header prefills, so the new issue lands in that group. */
function defaultsFor(groups: IssueGroup[], teamId: string): CreateIssueDefaults {
  const d: CreateIssueDefaults = { teamId };
  for (const g of groups) {
    const patch = patchForGroup(g);
    if (!patch) continue;
    if (patch.stateId) d.stateId = patch.stateId;
    if (patch.assigneeId !== undefined) d.assigneeId = patch.assigneeId;
    if (patch.projectId !== undefined) d.projectId = patch.projectId;
    if (patch.priority !== undefined) d.priority = patch.priority;
    if (patch.cycleId !== undefined) d.cycleId = patch.cycleId;
  }
  if (groups.some((g) => g.field === "label" && typeof g.value === "string"))
    d.labelIds = groups.flatMap((g) =>
      g.field === "label" && typeof g.value === "string" ? [g.value] : [],
    );
  return d;
}

/** Sets the fields of the groups an issue was dropped into, with an Undo toast. */
function moveIssue(
  workspaceId: string,
  issue: SyncedIssue,
  groups: IssueGroup[],
  lookups: IssueLookups,
) {
  const patch = Object.assign(
    {},
    ...groups.map((g) => patchForGroup(g) ?? {}),
  ) as Partial<SyncedIssue>;
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  const changed = keys.filter((k) => patch[k] !== issue[k]);
  if (changed.length === 0) return;
  const before = Object.fromEntries(changed.map((k) => [k, issue[k]]));
  const after = Object.fromEntries(changed.map((k) => [k, patch[k]]));
  void updateIssue(workspaceId, issue.id, after);
  const key = lookups.teams.get(issue.teamId)?.key ?? "?";
  const to = groups.map((g) => g.label).join(" · ");
  toast(`${issueIdentifier(key, issue.number)} moved to ${to}`, {
    action: { label: "Undo", onClick: () => void updateIssue(workspaceId, issue.id, before) },
  });
}

/** The glyph in front of a group's name. */
export function GroupIcon({
  group,
  lookups,
  teamStates,
}: {
  group: IssueGroup;
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
}) {
  const v = group.value;
  switch (group.field) {
    case "status": {
      const state = typeof v === "string" ? lookups.states.get(v) : undefined;
      return <StateIcon state={state} states={teamStates ?? []} />;
    }
    case "statusType":
      return (
        <WorkflowStateIcon
          type={v as SyncedWorkflowState["type"]}
          color={
            v === "started" ? "#f2c94c" : v === "completed" ? "#5e6ad2" : "var(--muted-foreground)"
          }
        />
      );
    case "assignee": {
      const u = typeof v === "string" ? lookups.users.get(v) : undefined;
      return u ? (
        <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />
      ) : (
        <span
          aria-hidden="true"
          className="size-4 shrink-0 rounded-full border border-dashed border-muted-foreground/50"
        />
      );
    }
    case "project": {
      const p = typeof v === "string" ? lookups.projects.get(v) : undefined;
      return p ? (
        <ProjectIcon project={p} className="size-3.5" />
      ) : (
        <Box className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      );
    }
    case "priority":
      return (
        <PriorityIcon level={v as SyncedIssue["priority"]} className="text-muted-foreground" />
      );
    case "label": {
      const label =
        typeof v === "string"
          ? [...lookups.labelsByIssue.values()].flat().find((l) => l.id === v)
          : undefined;
      return (
        <span
          aria-hidden="true"
          className={cn(
            "size-2.5 shrink-0 rounded-full",
            !label && "border border-dashed border-muted-foreground/50",
          )}
          style={label ? { backgroundColor: label.color } : undefined}
        />
      );
    }
    case "cycle": {
      const c = typeof v === "string" ? lookups.cycles.get(v) : undefined;
      return (
        <CycleIcon phase={c ? (c.completedAt ? "past" : "current") : "none"} className="size-3.5" />
      );
    }
    default:
      return null;
  }
}

function useCollapsed() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return [collapsed, toggle] as const;
}

/* ---------------------------------- Board ---------------------------------- */

function IssueBoardView({
  issues,
  teamStates,
  lookups,
  workspaceKey,
  workspaceId,
  teamId,
}: ViewProps) {
  const display = useDisplay();
  const ctx = useMemo(() => contextOf(lookups, teamStates), [lookups, teamStates]);
  const grouping = effective(display.grouping, teamStates);
  const subGrouping = effective(display.subGrouping, teamStates);
  const { showEmptyGroups: showEmpty, groupsReversed: reversed } = display;
  // Columns come from every issue so lanes line up; status shows all states, as a board should.
  const columns = useMemo(
    () =>
      groupIssues(issues, grouping, ctx, {
        reversed,
        showEmpty: showEmpty || grouping === "status",
      }),
    [issues, grouping, ctx, showEmpty, reversed],
  );
  const lanes = useMemo(
    () =>
      subGrouping === "none" || subGrouping === grouping
        ? null
        : groupIssues(issues, subGrouping, ctx, { reversed }),
    [issues, subGrouping, grouping, ctx, reversed],
  );
  const byId = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const [over, setOver] = useState<string | null>(null);
  const [collapsed, toggle] = useCollapsed();

  const column = (col: IssueGroup, items: SyncedIssue[], lane?: IssueGroup) => {
    const target = lane ? [col, lane] : [col];
    const droppable = target.every((g) => patchForGroup(g));
    const dropKey = `${lane?.key ?? ""}|${col.key}`;
    return (
      <section
        key={dropKey}
        aria-label={lane ? `${col.label}, ${lane.label}` : col.label}
        className={cn(
          "flex w-[280px] shrink-0 flex-col rounded-xl bg-subtle transition-colors md:w-[300px]",
          over === dropKey && "bg-primary/5 ring-2 ring-primary/25",
        )}
        onDragOver={(e) => {
          if (!droppable || !e.dataTransfer.types.includes(ISSUE_DRAG_TYPE)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (over !== dropKey) setOver(dropKey);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(null);
          const issue = byId.get(e.dataTransfer.getData(ISSUE_DRAG_TYPE));
          if (issue) moveIssue(workspaceId, issue, target, lookups);
        }}
      >
        {!lane && (
          <header className="flex h-10 shrink-0 items-center gap-2 px-3">
            <GroupIcon group={col} lookups={lookups} teamStates={teamStates} />
            <h2 className="truncate text-[13px] font-medium">{col.label}</h2>
            <span className="text-[12px] text-muted-foreground tabular-nums">{items.length}</span>
            {teamId && (
              <Button
                variant="ghost"
                size="icon-xs"
                className="ml-auto text-muted-foreground"
                aria-label={`New issue in ${col.label}`}
                onClick={() => openCreateIssue(defaultsFor(target, teamId))}
              >
                <Plus aria-hidden="true" />
              </Button>
            )}
          </header>
        )}
        <div
          className={cn(
            "flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2",
            lane ? "pt-2" : "overflow-y-auto",
          )}
        >
          {items.map((issue) => (
            <IssueCard key={issue.id} issue={issue} lookups={lookups} workspaceKey={workspaceKey} />
          ))}
        </div>
      </section>
    );
  };

  if (!lanes)
    return (
      <div
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 md:px-5"
        data-testid="issue-board"
      >
        {columns.map((col) => column(col, col.issues))}
      </div>
    );

  // Swimlanes: sticky column headers on top, one row of columns per sub-group.
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 md:px-5" data-testid="issue-board">
      <div className="sticky top-0 z-10 flex w-max gap-3 bg-background pb-2">
        {columns.map((col) => (
          <div
            key={col.key}
            className="flex h-9 w-[280px] shrink-0 items-center gap-2 px-3 md:w-[300px]"
          >
            <GroupIcon group={col} lookups={lookups} teamStates={teamStates} />
            <h2 className="truncate text-[13px] font-medium">{col.label}</h2>
            <span className="text-[12px] text-muted-foreground tabular-nums">
              {col.issues.length}
            </span>
          </div>
        ))}
      </div>
      {lanes.map((lane) => {
        const ids = new Set(lane.issues.map((i) => i.id));
        const open = !collapsed.has(lane.key);
        return (
          <section key={lane.key} aria-label={lane.label} className="mb-3 w-max">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => toggle(lane.key)}
              className="sticky left-0 flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <ChevronRight
                className={cn(
                  "size-3 text-muted-foreground transition-transform",
                  open && "rotate-90",
                )}
                aria-hidden="true"
              />
              <GroupIcon group={lane} lookups={lookups} teamStates={teamStates} />
              {lane.label}
              <span className="text-[12px] font-normal text-muted-foreground tabular-nums">
                {lane.issues.length}
              </span>
            </button>
            {open && (
              <div className="flex gap-3">
                {columns.map((col) =>
                  column(
                    col,
                    col.issues.filter((i) => ids.has(i.id)),
                    lane,
                  ),
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* ---------------------------------- List ----------------------------------- */

function GroupHeader({
  group,
  count,
  open,
  onToggle,
  lookups,
  teamStates,
  onCreate,
  sub = false,
}: {
  group: IssueGroup;
  count: number;
  open: boolean;
  onToggle: () => void;
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
  onCreate?: () => void;
  sub?: boolean;
}) {
  return (
    <header
      className={cn(
        "group/header flex items-center gap-2 pr-3 pl-2 md:pr-4",
        sub
          ? "h-8 md:pl-5"
          : "sticky top-0 z-10 mx-2 mt-1 h-9 rounded-lg bg-subtle/95 backdrop-blur-sm md:mx-3",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-muted-foreground/70 transition-transform",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
        <GroupIcon group={group} lookups={lookups} teamStates={teamStates} />
        <h2 className={cn("truncate font-medium", sub ? "text-[12px]" : "text-[13px]")}>
          {group.label}
        </h2>
        <span className="text-[12px] text-muted-foreground tabular-nums">{count}</span>
      </button>
      {onCreate && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={`New issue in ${group.label}`}
          onClick={onCreate}
        >
          <Plus aria-hidden="true" />
        </Button>
      )}
    </header>
  );
}

function IssueListView({ issues, teamStates, lookups, workspaceKey, teamId }: ViewProps) {
  const display = useDisplay();
  const ctx = useMemo(() => contextOf(lookups, teamStates), [lookups, teamStates]);
  const grouping = effective(display.grouping, teamStates);
  const subGrouping = effective(display.subGrouping, teamStates);
  const groups = useMemo(
    () =>
      groupIssues(issues, grouping, ctx, {
        showEmpty: display.showEmptyGroups,
        reversed: display.groupsReversed,
      }),
    [issues, grouping, ctx, display.showEmptyGroups, display.groupsReversed],
  );
  const [collapsed, toggle] = useCollapsed();
  const nested = subGrouping !== "none" && subGrouping !== grouping;
  const rows = (items: SyncedIssue[], indent = false) =>
    items.map((issue) => (
      <IssueRow
        key={issue.id}
        issue={issue}
        lookups={lookups}
        workspaceKey={workspaceKey}
        indent={indent}
      />
    ));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6" data-testid="issue-list">
      {groups.map((group) => {
        if (grouping === "none") return <Fragment key={group.key}>{rows(group.issues)}</Fragment>;
        const open = !collapsed.has(group.key);
        return (
          <section key={group.key} aria-label={group.label}>
            <GroupHeader
              group={group}
              count={group.issues.length}
              open={open}
              onToggle={() => toggle(group.key)}
              lookups={lookups}
              teamStates={teamStates}
              onCreate={teamId ? () => openCreateIssue(defaultsFor([group], teamId)) : undefined}
            />
            {open &&
              (nested
                ? groupIssues(group.issues, subGrouping, ctx, {
                    reversed: display.groupsReversed,
                  }).map((sub) => {
                    const key = `${group.key}/${sub.key}`;
                    const subOpen = !collapsed.has(key);
                    return (
                      <section key={key} aria-label={`${group.label}, ${sub.label}`}>
                        <GroupHeader
                          sub
                          group={sub}
                          count={sub.issues.length}
                          open={subOpen}
                          onToggle={() => toggle(key)}
                          lookups={lookups}
                          teamStates={teamStates}
                        />
                        {subOpen && rows(sub.issues, true)}
                      </section>
                    );
                  })
                : rows(group.issues))}
          </section>
        );
      })}
    </div>
  );
}

/** Flat list grouped by each issue's own team states (cycle and project pages span teams). */
function CrossTeamIssueListView({
  issues,
  lookups,
  workspaceKey,
}: {
  issues: SyncedIssue[];
  lookups: IssueLookups;
  workspaceKey: string;
}) {
  const ctx = useMemo(() => contextOf(lookups), [lookups]);
  const groups = useMemo(() => groupIssues(issues, "statusType", ctx), [issues, ctx]);
  const [collapsed, toggle] = useCollapsed();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6" data-testid="issue-list">
      {groups.map((group) => {
        const open = !collapsed.has(group.key);
        return (
          <section key={group.key} aria-label={group.label}>
            <GroupHeader
              group={group}
              count={group.issues.length}
              open={open}
              onToggle={() => toggle(group.key)}
              lookups={lookups}
            />
            {open &&
              group.issues.map((issue) => (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  lookups={lookups}
                  workspaceKey={workspaceKey}
                />
              ))}
          </section>
        );
      })}
    </div>
  );
}

// Each view gets Ctrl/⌘+F (find in view, S5) on top of what the page already filtered.
export function IssueBoard(props: ViewProps) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <IssueBoardView {...props} issues={issues} />
    </>
  );
}

export function IssueList(props: ViewProps) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <IssueListView {...props} issues={issues} />
    </>
  );
}

export function CrossTeamIssueList(props: Parameters<typeof CrossTeamIssueListView>[0]) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <CrossTeamIssueListView {...props} issues={issues} />
    </>
  );
}
