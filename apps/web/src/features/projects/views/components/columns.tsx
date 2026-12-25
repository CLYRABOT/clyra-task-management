/**
 * The table's columns: icon, default width and the cell. Cells that edit open the same pickers
 * the project page uses; guests see the same cells read-only. Data comes from FIELDS/ProjectRow.
 */
import {
  type PlannedDate,
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
  type SyncedProjectLabel,
  type SyncedTeam,
  type SyncedUser,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  CalendarCheck,
  CalendarPlus,
  ChartNoAxesColumn,
  CircleDot,
  Clock,
  Copy,
  Diamond,
  FileText,
  Flag,
  type LucideIcon,
  Network,
  SignalHigh,
  Tag,
  Target,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  createProjectLabel,
  PriorityPicker,
  ProjectIcon,
  ProjectStatusIcon,
  relativeTime,
  TeamIcon,
  updateProject,
} from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { formatPlanned, PlannedDatePicker } from "../../components/planned-date-picker.tsx";
import {
  LeadPicker,
  MembersPicker,
  ProjectLabelsPicker,
  ProjectStatusPicker,
  TeamsPicker,
} from "../../components/project-pickers.tsx";
import type { ProjectRow } from "../model/rows.ts";
import type { ColumnId } from "../model/views.ts";
import { AvatarStack, Health, ProgressBar, shortDay } from "./bits.tsx";

export type CellContext = {
  canEdit: boolean;
  workspaceKey: string;
  users: SyncedUser[];
  teams: SyncedTeam[];
  labels: SyncedProjectLabel[];
};

export type Column = {
  icon: LucideIcon;
  width: number;
  cell: (r: ProjectRow, ctx: CellContext) => ReactNode;
};

/** Rejections are toasted by the sync engine. */
const ignore = () => {};
const update = (r: ProjectRow, patch: Parameters<typeof updateProject>[2]) =>
  void updateProject(r.project.workspaceId, r.project.id, patch).catch(ignore);

const planned = (date: string | null, resolution: PlannedDate["resolution"] | null) =>
  date && resolution ? { date, resolution } : null;

const Empty = () => <span className="text-muted-foreground/60">—</span>;

/** A cell that opens a picker: the whole cell is the button. */
function CellButton({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-full w-full min-w-0 items-center gap-2 px-3 text-left outline-none hover:bg-accent/50 focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset disabled:cursor-default disabled:hover:bg-transparent data-[state=open]:bg-accent/60",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** A read-only cell's padding and alignment. */
function Plain({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cn("flex h-full min-w-0 items-center gap-2 px-3", className)}>{children}</span>
  );
}

/** Wraps the trigger in its picker when the viewer can edit. */
const editable = (
  ctx: CellContext,
  picker: (trigger: ReactElement) => ReactNode,
  trigger: ReactElement,
) => (ctx.canEdit ? picker(trigger) : trigger);

export const COLUMNS: Record<ColumnId, Column> = {
  name: {
    icon: FileText,
    width: 300,
    cell: (r, ctx) => (
      <Link
        to="/$workspace/project/$projectId"
        params={{ workspace: ctx.workspaceKey, projectId: r.project.id }}
        className="group/name flex h-full min-w-0 items-center gap-2.5 px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
      >
        <ProjectIcon project={r.project} className="size-4" />
        <span className="truncate font-medium group-hover/name:underline">{r.project.name}</span>
        {r.teams[0] && (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {r.teams[0].key}
            {r.teams.length > 1 && ` +${r.teams.length - 1}`}
          </span>
        )}
      </Link>
    ),
  },
  status: {
    icon: CircleDot,
    width: 150,
    cell: (r, ctx) => {
      const label = PROJECT_STATUSES.find((s) => s.id === r.project.status)?.label;
      return editable(
        ctx,
        (t) => (
          <ProjectStatusPicker
            value={r.project.status}
            onChange={(status) => update(r, { status })}
          >
            {t}
          </ProjectStatusPicker>
        ),
        <CellButton aria-label={`Status: ${label}`} disabled={!ctx.canEdit}>
          <ProjectStatusIcon status={r.project.status} progress={r.progress} />
          <span className="truncate">{label}</span>
        </CellButton>,
      );
    },
  },
  health: {
    icon: Activity,
    width: 130,
    cell: (r) => (
      <Plain>
        <Health health={r.health} />
      </Plain>
    ),
  },
  progress: {
    icon: ChartNoAxesColumn,
    width: 180,
    cell: (r) =>
      r.stats.total ? (
        <Plain className="gap-3">
          <ProgressBar row={r} className="min-w-12 flex-1" />
          <span className="w-9 shrink-0 text-right text-[12px] text-muted-foreground tabular-nums">
            {Math.round(r.progress * 100)}%
          </span>
        </Plain>
      ) : (
        <Plain>
          <Empty />
        </Plain>
      ),
  },
  priority: {
    icon: SignalHigh,
    width: 130,
    cell: (r, ctx) => {
      const priority = r.project.priority as Priority;
      const label = PRIORITIES[priority]?.label;
      return editable(
        ctx,
        (t) => (
          <PriorityPicker value={priority} onChange={(p) => update(r, { priority: p })}>
            {t}
          </PriorityPicker>
        ),
        <CellButton aria-label={`Priority: ${label}`} disabled={!ctx.canEdit}>
          <PriorityIcon level={priority} className="text-muted-foreground" />
          <span className={cn("truncate", priority === 0 && "text-muted-foreground")}>{label}</span>
        </CellButton>,
      );
    },
  },
  lead: {
    icon: UserRound,
    width: 170,
    cell: (r, ctx) =>
      editable(
        ctx,
        (t) => (
          <LeadPicker
            users={ctx.users}
            value={r.project.leadId}
            onChange={(leadId) => update(r, { leadId })}
          >
            {t}
          </LeadPicker>
        ),
        <CellButton aria-label={`Lead: ${r.lead?.name ?? "None"}`} disabled={!ctx.canEdit}>
          {r.lead ? (
            <>
              <UserAvatar
                id={r.lead.id}
                name={r.lead.name}
                image={r.lead.image}
                className="size-5"
              />
              <span className="truncate">{r.lead.name}</span>
            </>
          ) : (
            <Empty />
          )}
        </CellButton>,
      ),
  },
  members: {
    icon: Users,
    width: 150,
    cell: (r, ctx) =>
      editable(
        ctx,
        (t) => (
          <MembersPicker
            users={ctx.users}
            value={r.project.memberIds}
            onChange={(memberIds) => update(r, { memberIds })}
          >
            {t}
          </MembersPicker>
        ),
        <CellButton aria-label={`Members: ${r.members.length}`} disabled={!ctx.canEdit}>
          {r.members.length ? <AvatarStack users={r.members} max={4} /> : <Empty />}
        </CellButton>,
      ),
  },
  teams: {
    icon: UsersRound,
    width: 170,
    cell: (r, ctx) =>
      editable(
        ctx,
        (t) => (
          <TeamsPicker
            teams={ctx.teams}
            value={r.project.teamIds}
            onChange={(teamIds) => update(r, { teamIds })}
          >
            {t}
          </TeamsPicker>
        ),
        <CellButton
          aria-label={`Teams: ${r.teams.map((t) => t.name).join(", ")}`}
          disabled={!ctx.canEdit}
        >
          {r.teams[0] ? (
            <>
              <TeamIcon team={r.teams[0]} />
              <span className="truncate">{r.teams[0].name}</span>
              {r.teams.length > 1 && (
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  +{r.teams.length - 1}
                </span>
              )}
            </>
          ) : (
            <Empty />
          )}
        </CellButton>,
      ),
  },
  labels: {
    icon: Tag,
    width: 190,
    cell: (r, ctx) =>
      editable(
        ctx,
        (t) => (
          <ProjectLabelsPicker
            labels={ctx.labels}
            value={r.project.labelIds}
            onChange={(labelIds) => update(r, { labelIds })}
            onCreate={(name, color) => createProjectLabel(r.project.workspaceId, { name, color })}
          >
            {t}
          </ProjectLabelsPicker>
        ),
        <CellButton
          aria-label={`Labels: ${r.labels.map((l) => l.name).join(", ") || "None"}`}
          disabled={!ctx.canEdit}
        >
          {r.labels.length ? (
            <span className="flex min-w-0 gap-1 overflow-hidden">
              {r.labels.map((l) => (
                <span
                  key={l.id}
                  className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium"
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: l.color }}
                  />
                  {l.name}
                </span>
              ))}
            </span>
          ) : (
            <Empty />
          )}
        </CellButton>,
      ),
  },
  start: {
    icon: CalendarPlus,
    width: 140,
    cell: (r, ctx) => {
      const value = planned(r.project.startDate, r.project.startDateResolution);
      return editable(
        ctx,
        (t) => (
          <PlannedDatePicker
            label="Start date"
            value={value}
            onChange={(v) => update(r, { startDate: v })}
          >
            {t}
          </PlannedDatePicker>
        ),
        <CellButton aria-label={`Start: ${formatPlanned(value) ?? "None"}`} disabled={!ctx.canEdit}>
          {value ? <span className="truncate">{formatPlanned(value)}</span> : <Empty />}
        </CellButton>,
      );
    },
  },
  target: {
    icon: CalendarCheck,
    width: 140,
    cell: (r, ctx) => {
      const value = planned(r.project.targetDate, r.project.targetDateResolution);
      return editable(
        ctx,
        (t) => (
          <PlannedDatePicker
            label="Target date"
            value={value}
            onChange={(v) => update(r, { targetDate: v })}
          >
            {t}
          </PlannedDatePicker>
        ),
        <CellButton
          aria-label={`Target: ${formatPlanned(value) ?? "None"}`}
          disabled={!ctx.canEdit}
        >
          {value ? (
            <span className={cn("truncate", r.overdue && "text-red-600 dark:text-red-400")}>
              {formatPlanned(value)}
            </span>
          ) : (
            <Empty />
          )}
        </CellButton>,
      );
    },
  },
  milestone: {
    icon: Diamond,
    width: 190,
    cell: (r) => (
      <Plain>
        {r.nextMilestone ? (
          <>
            <Diamond className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{r.nextMilestone.name}</span>
            {r.nextMilestone.targetDate && (
              <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
                {shortDay(r.nextMilestone.targetDate)}
              </span>
            )}
          </>
        ) : (
          <Empty />
        )}
      </Plain>
    ),
  },
  issues: {
    icon: Copy,
    width: 120,
    cell: (r) => (
      <Plain className="justify-end tabular-nums">
        {r.stats.total ? (
          <>
            <span>
              {r.stats.done}
              <span className="text-muted-foreground">/{r.stats.total}</span>
            </span>
            {r.stats.overdue > 0 && (
              <span
                title={`${r.stats.overdue} overdue`}
                className="text-[11px] text-red-600 dark:text-red-400"
              >
                {r.stats.overdue}!
              </span>
            )}
          </>
        ) : (
          <Empty />
        )}
      </Plain>
    ),
  },
  initiatives: {
    icon: Target,
    width: 180,
    cell: (r) => (
      <Plain>
        {r.initiatives.length ? (
          <span className="truncate">{r.initiatives.map((i) => i.name).join(", ")}</span>
        ) : (
          <Empty />
        )}
      </Plain>
    ),
  },
  updated: {
    icon: Clock,
    width: 140,
    cell: (r) => (
      <Plain className={cn(r.stale && "text-amber-600 dark:text-amber-400")}>
        {r.lastUpdateAt ? relativeTime(r.lastUpdateAt) : <Empty />}
      </Plain>
    ),
  },
  created: {
    icon: Flag,
    width: 120,
    cell: (r) => <Plain className="text-muted-foreground">{shortDay(r.project.createdAt)}</Plain>,
  },
  summary: {
    icon: Network,
    width: 260,
    cell: (r) => (
      <Plain>
        {r.project.summary ? (
          <span className="truncate text-muted-foreground">{r.project.summary}</span>
        ) : (
          <Empty />
        )}
      </Plain>
    ),
  },
};
