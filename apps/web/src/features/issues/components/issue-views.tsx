import { issueIdentifier, type SyncedIssue, type SyncedWorkflowState } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Box, ChevronRight, Ellipsis, EyeOff, Plus } from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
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
import {
  type CreateIssueDefaults,
  openCreateIssue,
  useDisplay,
  useSetDisplay,
} from "../ui-store.ts";
import { StateIcon } from "./bits.tsx";
import { CycleIcon } from "./cycle-bits.tsx";
import { FindBar, useFindFiltered } from "./find-in-view.tsx";
import { ISSUE_DRAG_TYPE, IssueCard, IssueRow } from "./issue-card.tsx";
import { ProjectIcon } from "./project-bits.tsx";
import { VirtualCards, VirtualLanes } from "./virtual-cards.tsx";
import { VirtualGroupedList, type VirtualListItem } from "./virtual-grouped-list.tsx";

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

type GroupIconProps = {
  group: IssueGroup;
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
};

/** The group's value as an id, for the groupings whose value is a row id. */
function groupId(group: IssueGroup): string | undefined {
  return typeof group.value === "string" ? group.value : undefined;
}

function statusTypeColor(type: unknown): string {
  if (type === "started") return "#f2c94c";
  if (type === "completed") return "#5e6ad2";
  return "var(--muted-foreground)";
}

function cyclePhaseOf(cycle: { completedAt: string | null } | undefined) {
  if (!cycle) return "none";
  return cycle.completedAt ? "past" : "current";
}

/** One renderer per grouping; "none" has no glyph. */
const GROUP_ICONS: Partial<Record<Grouping, (p: GroupIconProps) => React.ReactNode>> = {
  status: ({ group, lookups, teamStates }) => {
    const id = groupId(group);
    const state = id === undefined ? undefined : lookups.states.get(id);
    return <StateIcon state={state} states={teamStates ?? []} />;
  },
  statusType: ({ group }) => (
    <WorkflowStateIcon
      type={group.value as SyncedWorkflowState["type"]}
      color={statusTypeColor(group.value)}
    />
  ),
  assignee: ({ group, lookups }) => {
    const id = groupId(group);
    const u = id === undefined ? undefined : lookups.users.get(id);
    return u ? (
      <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />
    ) : (
      <span
        aria-hidden="true"
        className="size-4 shrink-0 rounded-full border border-dashed border-muted-foreground/50"
      />
    );
  },
  project: ({ group, lookups }) => {
    const id = groupId(group);
    const p = id === undefined ? undefined : lookups.projects.get(id);
    return p ? (
      <ProjectIcon project={p} className="size-3.5" />
    ) : (
      <Box className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    );
  },
  priority: ({ group }) => (
    <PriorityIcon
      level={group.value as SyncedIssue["priority"]}
      className="text-muted-foreground"
    />
  ),
  label: ({ group, lookups }) => {
    const id = groupId(group);
    const label =
      id === undefined
        ? undefined
        : [...lookups.labelsByIssue.values()].flat().find((l) => l.id === id);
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
  },
  cycle: ({ group, lookups }) => {
    const id = groupId(group);
    const c = id === undefined ? undefined : lookups.cycles.get(id);
    return <CycleIcon phase={cyclePhaseOf(c)} className="size-3.5" />;
  },
};

/** The glyph in front of a group's name. */
export function GroupIcon(props: GroupIconProps) {
  const render = GROUP_ICONS[props.group.field];
  return render ? render(props) : null;
}

function useCollapsed() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback(
    (key: string) =>
      setCollapsed((s) => {
        const next = new Set(s);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  return [collapsed, toggle] as const;
}

/* ---------------------------------- Board ---------------------------------- */

/** Drag-over state and drop handlers for one drop target (a column, a lane cell, a hidden row). */
function useDropTarget(workspaceId: string, lookups: IssueLookups, byId: Map<string, SyncedIssue>) {
  const [over, setOver] = useState<string | null>(null);
  const bind = (key: string, target: IssueGroup[]) => {
    const droppable = target.every((g) => patchForGroup(g));
    return {
      isOver: over === key,
      handlers: {
        onDragOver: (e: React.DragEvent) => {
          if (!droppable || !e.dataTransfer.types.includes(ISSUE_DRAG_TYPE)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (over !== key) setOver(key);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          setOver(null);
          const issue = byId.get(e.dataTransfer.getData(ISSUE_DRAG_TYPE));
          if (issue) moveIssue(workspaceId, issue, target, lookups);
        },
      },
    };
  };
  return bind;
}

function ColumnHeader({
  group,
  count,
  lookups,
  teamStates,
  onCreate,
  onHide,
}: {
  group: IssueGroup;
  count: number;
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
  onCreate?: () => void;
  onHide: () => void;
}) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 pr-1.5 pl-3">
      <GroupIcon group={group} lookups={lookups} teamStates={teamStates} />
      <h2 className="truncate text-[13px] font-medium">{group.label}</h2>
      <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span>
      <div className="ml-auto flex items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`${group.label} column options`}
              className="text-muted-foreground opacity-0 group-hover/column:opacity-100 focus-visible:opacity-100 data-[state=open]:bg-accent data-[state=open]:opacity-100"
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            {onCreate && (
              <DropdownMenuItem className="gap-2 text-[13px]" onSelect={onCreate}>
                <Plus aria-hidden="true" /> New issue
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="gap-2 text-[13px]" onSelect={onHide}>
              <EyeOff aria-hidden="true" /> Hide column
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
      </div>
    </header>
  );
}

/** Columns the viewer hid: click one to show it again, or drop a card on it. */
function HiddenColumns({
  groups,
  lookups,
  teamStates,
  onShow,
  bind,
}: {
  groups: IssueGroup[];
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
  onShow: (key: string) => void;
  bind: ReturnType<typeof useDropTarget>;
}) {
  const [open, setOpen] = useState(true);
  if (groups.length === 0) return null;
  return (
    <section aria-label="Hidden columns" className="w-[260px] shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-full items-center gap-2 rounded-lg px-2 text-[13px] font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronRight
          className={cn("size-3 text-muted-foreground transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
        Hidden columns
      </button>
      {open && (
        <ul className="flex flex-col gap-1.5">
          {groups.map((g) => {
            const drop = bind(`hidden|${g.key}`, [g]);
            return (
              <li key={g.key}>
                <button
                  type="button"
                  aria-label={`Show column ${g.label}`}
                  title="Show column"
                  onClick={() => onShow(g.key)}
                  {...drop.handlers}
                  className={cn(
                    "flex h-10 w-full items-center gap-2.5 rounded-lg border border-border/70 bg-subtle/70 px-3 text-left text-[13px] outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/50",
                    drop.isOver && "border-primary/40 bg-primary/10",
                  )}
                >
                  <GroupIcon group={g} lookups={lookups} teamStates={teamStates} />
                  <span className="min-w-0 flex-1 truncate font-medium">{g.label}</span>
                  <span className="text-muted-foreground tabular-nums">{g.issues.length}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const columnClass =
  "group/column flex w-[300px] shrink-0 flex-col rounded-xl bg-subtle/70 transition-colors md:w-[320px] dark:bg-subtle/50";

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
  const { showEmptyGroups: showEmpty, groupsReversed: reversed, hiddenColumns } = display;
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
  const bind = useDropTarget(workspaceId, lookups, byId);
  const [collapsed, toggle] = useCollapsed();
  const boardRef = useRef<HTMLDivElement>(null);

  const hiddenSet = new Set(hiddenColumns);
  const visible = columns.filter((c) => !hiddenSet.has(c.key));
  const hidden = columns.filter((c) => hiddenSet.has(c.key));
  const setDisplay = useSetDisplay();
  const hide = (key: string) => setDisplay({ hiddenColumns: [...hiddenColumns, key] });
  const show = (key: string) =>
    setDisplay({ hiddenColumns: hiddenColumns.filter((k) => k !== key) });
  const create = (target: IssueGroup[]) =>
    teamId ? () => openCreateIssue(defaultsFor(target, teamId)) : undefined;

  const card = (issue: SyncedIssue) => (
    <IssueCard issue={issue} lookups={lookups} workspaceKey={workspaceKey} />
  );
  const cards = (items: SyncedIssue[]) =>
    items.map((issue) => (
      <IssueCard key={issue.id} issue={issue} lookups={lookups} workspaceKey={workspaceKey} />
    ));

  const addButton = (label: string, onCreate?: () => void) =>
    onCreate && (
      <button
        type="button"
        aria-label={`Add issue to ${label}`}
        onClick={onCreate}
        className="flex h-8 w-full shrink-0 items-center justify-center rounded-lg border border-border/70 text-muted-foreground opacity-0 transition-[opacity,background-color] outline-none group-hover/column:opacity-100 hover:bg-accent/50 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Plus className="size-4" aria-hidden="true" />
      </button>
    );

  const hiddenList = (
    <HiddenColumns
      groups={hidden}
      lookups={lookups}
      teamStates={teamStates}
      onShow={show}
      bind={bind}
    />
  );

  if (!lanes)
    return (
      <div
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 md:px-5"
        data-testid="issue-board"
      >
        {visible.map((col) => {
          const drop = bind(col.key, [col]);
          const onCreate = create([col]);
          return (
            <section
              key={col.key}
              aria-label={col.label}
              className={cn(columnClass, drop.isOver && "bg-primary/5 ring-2 ring-primary/25")}
              {...drop.handlers}
            >
              <ColumnHeader
                group={col}
                count={col.issues.length}
                lookups={lookups}
                teamStates={teamStates}
                onCreate={onCreate}
                onHide={() => hide(col.key)}
              />
              <VirtualCards
                issues={col.issues}
                renderCard={card}
                footer={addButton(col.label, onCreate)}
              />
            </section>
          );
        })}
        {hiddenList}
      </div>
    );

  // Swimlanes: sticky column headers on top, one row of columns per sub-group.
  return (
    <div
      ref={boardRef}
      className="min-h-0 flex-1 overflow-auto p-3 md:px-5"
      data-testid="issue-board"
    >
      <div className="sticky top-0 z-10 flex w-max items-start gap-3 bg-background pb-2">
        {visible.map((col) => (
          <div key={col.key} className={cn(columnClass, "bg-transparent dark:bg-transparent")}>
            <ColumnHeader
              group={col}
              count={col.issues.length}
              lookups={lookups}
              teamStates={teamStates}
              onCreate={create([col])}
              onHide={() => hide(col.key)}
            />
          </div>
        ))}
        {hiddenList}
      </div>
      <VirtualLanes
        scrollRef={boardRef}
        lanes={lanes}
        renderLane={(lane) => {
          const ids = new Set(lane.issues.map((i) => i.id));
          const open = !collapsed.has(lane.key);
          return (
            <section aria-label={lane.label} className="w-max">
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
                  {visible.map((col) => {
                    const target = [col, lane];
                    const key = `${lane.key}|${col.key}`;
                    const drop = bind(key, target);
                    const onCreate = create(target);
                    return (
                      <section
                        key={key}
                        aria-label={`${col.label}, ${lane.label}`}
                        className={cn(
                          columnClass,
                          "min-h-16 gap-2 p-2",
                          drop.isOver && "bg-primary/5 ring-2 ring-primary/25",
                        )}
                        {...drop.handlers}
                      >
                        {cards(col.issues.filter((i) => ids.has(i.id)))}
                        {addButton(`${col.label}, ${lane.label}`, onCreate)}
                      </section>
                    );
                  })}
                </div>
              )}
            </section>
          );
        }}
      />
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

// Fixed heights (px) of the list's lines; the virtualizer lays them out without measuring.
const ROW_H = 40;
const HEADER_H = 40; // h-9 plus mt-1
const SUB_HEADER_H = 32;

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

  // One flat list of headers and rows; only the lines near the viewport are mounted.
  const items = useMemo(() => {
    const out: VirtualListItem[] = [];
    const row = (issue: SyncedIssue, section?: VirtualListItem["section"], indent = false) =>
      out.push({
        key: `${section?.key ?? ""}:${issue.id}`,
        size: ROW_H,
        section,
        render: () => (
          <IssueRow issue={issue} lookups={lookups} workspaceKey={workspaceKey} indent={indent} />
        ),
      });
    for (const group of groups) {
      if (grouping === "none") {
        for (const issue of group.issues) row(issue);
        continue;
      }
      const section = { key: group.key, label: group.label };
      const open = !collapsed.has(group.key);
      out.push({
        key: `h:${group.key}`,
        size: HEADER_H,
        section,
        sticky: true,
        render: () => (
          <GroupHeader
            group={group}
            count={group.issues.length}
            open={open}
            onToggle={() => toggle(group.key)}
            lookups={lookups}
            teamStates={teamStates}
            onCreate={teamId ? () => openCreateIssue(defaultsFor([group], teamId)) : undefined}
          />
        ),
      });
      if (!open) continue;
      if (!nested) {
        for (const issue of group.issues) row(issue, section);
        continue;
      }
      for (const sub of groupIssues(group.issues, subGrouping, ctx, {
        reversed: display.groupsReversed,
      })) {
        const key = `${group.key}/${sub.key}`;
        const subOpen = !collapsed.has(key);
        out.push({
          key: `h:${key}`,
          size: SUB_HEADER_H,
          section,
          render: () => (
            <GroupHeader
              sub
              group={sub}
              count={sub.issues.length}
              open={subOpen}
              onToggle={() => toggle(key)}
              lookups={lookups}
              teamStates={teamStates}
            />
          ),
        });
        if (subOpen)
          for (const issue of sub.issues)
            row(issue, { key: section.key, label: section.label }, true);
      }
    }
    return out;
  }, [
    groups,
    grouping,
    nested,
    subGrouping,
    collapsed,
    toggle,
    ctx,
    display.groupsReversed,
    lookups,
    teamStates,
    teamId,
    workspaceKey,
  ]);

  return (
    <VirtualGroupedList
      items={items}
      className="min-h-0 flex-1 overflow-y-auto pb-6"
      testId="issue-list"
    />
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
  const items = useMemo(() => {
    const out: VirtualListItem[] = [];
    for (const group of groups) {
      const section = { key: group.key, label: group.label };
      const open = !collapsed.has(group.key);
      out.push({
        key: `h:${group.key}`,
        size: HEADER_H,
        section,
        sticky: true,
        render: () => (
          <GroupHeader
            group={group}
            count={group.issues.length}
            open={open}
            onToggle={() => toggle(group.key)}
            lookups={lookups}
          />
        ),
      });
      if (!open) continue;
      for (const issue of group.issues)
        out.push({
          key: `${group.key}:${issue.id}`,
          size: ROW_H,
          section,
          render: () => <IssueRow issue={issue} lookups={lookups} workspaceKey={workspaceKey} />,
        });
    }
    return out;
  }, [groups, collapsed, toggle, lookups, workspaceKey]);
  return (
    <VirtualGroupedList
      items={items}
      className="min-h-0 flex-1 overflow-y-auto pb-6"
      testId="issue-list"
    />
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
