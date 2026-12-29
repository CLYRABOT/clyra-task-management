/**
 * A project's editable properties, as chips under the title (overview) or as labeled rows
 * (sidebar). Both edit through updateProject; the server has the final say.
 */
import {
  type PlannedDate,
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
  type SyncedProject,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import {
  ArrowRight,
  CalendarClock,
  CalendarPlus,
  type LucideIcon,
  Tag,
  UserRound,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
  createProjectDependency,
  createProjectLabel,
  deleteProjectDependency,
  PriorityPicker,
  ProjectIcon,
  ProjectStatusIcon,
  TeamIcon,
  updateProject,
  useProjectDependencies,
  useProjectLabels,
  useProjects,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { formatPlanned, PlannedDatePicker } from "./planned-date-picker.tsx";
import {
  DependenciesPicker,
  LeadPicker,
  MembersPicker,
  ProjectLabelsPicker,
  ProjectStatusPicker,
  TeamsPicker,
} from "./project-pickers.tsx";

export type PropertyVariant = "chips" | "rows";

const planned = (date: string | null, resolution: PlannedDate["resolution"] | null) =>
  date && resolution ? { date, resolution } : null;

/** Rejections are toasted by the sync engine; nothing else to do here. */
const ignore = () => {};

type User = ReturnType<typeof useUsers>[number];
type Team = ReturnType<typeof useTeams>[number];
type Label = ReturnType<typeof useProjectLabels>[number];

export function ProjectProperties({
  project,
  variant,
  canEdit,
  progress,
}: {
  project: SyncedProject;
  variant: PropertyVariant;
  canEdit: boolean;
  /** 0–1, drawn in the In Progress status icon. */
  progress: number;
}) {
  const ws = project.workspaceId;
  const users = useUsers(ws);
  const teams = useTeams(ws);
  const labels = useProjectLabels(ws);
  const update = (patch: Parameters<typeof updateProject>[2]) =>
    void updateProject(ws, project.id, patch).catch(ignore);
  const status = PROJECT_STATUSES.find((s) => s.id === project.status);
  const lead = users.find((u) => u.id === project.leadId);
  const members = users.filter((u) => project.memberIds.includes(u.id));
  const projectTeams = teams.filter((t) => project.teamIds.includes(t.id));
  const projectLabels = labels.filter((l) => project.labelIds.includes(l.id));
  const start = planned(project.startDate, project.startDateResolution);
  const target = planned(project.targetDate, project.targetDateResolution);
  const priority = project.priority as Priority;
  const rows = variant === "rows";
  const Trigger = rows ? RowButton : Chip;
  const dateClass = rows ? "w-auto" : undefined;

  const field = (label: string, control: ReactNode, key = label) =>
    rows ? (
      <Row key={key} label={label}>
        {control}
      </Row>
    ) : (
      <span key={key} className="contents">
        {control}
      </span>
    );

  // Read-only viewers (guests) get the same layout with the pickers switched off.
  const pick = <P,>(
    picker: (children: React.ReactElement) => ReactNode,
    el: React.ReactElement<P>,
  ) => (canEdit ? picker(el) : el);

  return (
    <>
      {field(
        "Status",
        pick(
          (c) => (
            <ProjectStatusPicker value={project.status} onChange={(s) => update({ status: s })}>
              {c}
            </ProjectStatusPicker>
          ),
          <Trigger aria-label={`Status: ${status?.label}`} disabled={!canEdit}>
            <ProjectStatusIcon status={project.status} progress={progress} />
            <span>{status?.label}</span>
          </Trigger>,
        ),
      )}
      {field(
        "Priority",
        pick(
          (c) => (
            <PriorityPicker value={priority} onChange={(p) => update({ priority: p })}>
              {c}
            </PriorityPicker>
          ),
          <Trigger aria-label={`Priority: ${PRIORITIES[priority]?.label}`} disabled={!canEdit}>
            <PriorityIcon level={priority} className="text-muted-foreground" />
            <span>{PRIORITIES[priority]?.label}</span>
          </Trigger>,
        ),
      )}
      {field(
        "Lead",
        pick(
          (c) => (
            <LeadPicker
              users={users}
              value={project.leadId}
              onChange={(id) => update({ leadId: id })}
            >
              {c}
            </LeadPicker>
          ),
          <Trigger aria-label={`Lead: ${lead?.name ?? "None"}`} disabled={!canEdit}>
            <LeadValue lead={lead} />
          </Trigger>,
        ),
      )}
      {field(
        "Members",
        pick(
          (c) => (
            <MembersPicker
              users={users}
              value={project.memberIds}
              onChange={(ids) => update({ memberIds: ids })}
            >
              {c}
            </MembersPicker>
          ),
          <Trigger aria-label={`Members: ${members.length}`} disabled={!canEdit}>
            <MembersValue members={members} />
          </Trigger>,
        ),
      )}
      {field(
        "Dates",
        <span className="flex min-w-0 items-center gap-1">
          {pick(
            (c) => (
              <PlannedDatePicker
                label="Start date"
                value={start}
                onChange={(v) => update({ startDate: v })}
              >
                {c}
              </PlannedDatePicker>
            ),
            <Trigger
              aria-label={`Start date: ${formatPlanned(start) ?? "None"}`}
              disabled={!canEdit}
              className={dateClass}
            >
              <DateValue icon={CalendarPlus} date={start} placeholder="Start" />
            </Trigger>,
          )}
          <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          {pick(
            (c) => (
              <PlannedDatePicker
                label="Target date"
                value={target}
                onChange={(v) => update({ targetDate: v })}
              >
                {c}
              </PlannedDatePicker>
            ),
            <Trigger
              aria-label={`Target date: ${formatPlanned(target) ?? "None"}`}
              disabled={!canEdit}
              className={dateClass}
            >
              <DateValue icon={CalendarClock} date={target} placeholder="Target" />
            </Trigger>,
          )}
        </span>,
      )}
      {field(
        "Teams",
        pick(
          (c) => (
            <TeamsPicker
              teams={teams}
              value={project.teamIds}
              onChange={(ids) => update({ teamIds: ids })}
            >
              {c}
            </TeamsPicker>
          ),
          <Trigger aria-label="Teams" disabled={!canEdit}>
            <TeamsValue teams={projectTeams} />
          </Trigger>,
        ),
      )}
      {field(
        "Labels",
        pick(
          (c) => (
            <ProjectLabelsPicker
              labels={labels}
              value={project.labelIds}
              onChange={(ids) => update({ labelIds: ids })}
              onCreate={(name, color) => createProjectLabel(ws, { name, color })}
            >
              {c}
            </ProjectLabelsPicker>
          ),
          <Trigger
            aria-label="Labels"
            disabled={!canEdit}
            className={rows ? "h-auto min-h-7 flex-wrap py-1" : undefined}
          >
            <LabelsValue labels={projectLabels} />
          </Trigger>,
        ),
      )}
    </>
  );
}

// The *Value parts render fragments: the trigger styles its direct spans (truncation).

function LeadValue({ lead }: { lead: User | undefined }) {
  return (
    <>
      {lead ? (
        <UserAvatar id={lead.id} name={lead.name} image={lead.image} className="size-4" />
      ) : (
        <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className={cn(!lead && "text-muted-foreground")}>{lead?.name ?? "Add lead"}</span>
    </>
  );
}

function MembersValue({ members }: { members: User[] }) {
  return (
    <>
      {members.length ? (
        <span className="flex -space-x-1">
          {members.slice(0, 4).map((m) => (
            <UserAvatar
              key={m.id}
              id={m.id}
              name={m.name}
              image={m.image}
              className="size-4 ring-2 ring-background"
            />
          ))}
        </span>
      ) : (
        <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className={cn(!members.length && "text-muted-foreground")}>
        {members.length === 0
          ? "Add members"
          : members.length === 1
            ? members[0]?.name
            : `${members.length} members`}
      </span>
    </>
  );
}

function DateValue({
  icon: Icon,
  date,
  placeholder,
}: {
  icon: LucideIcon;
  date: PlannedDate | null;
  placeholder: string;
}) {
  return (
    <>
      <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <span className={cn(!date && "text-muted-foreground")}>
        {formatPlanned(date) ?? placeholder}
      </span>
    </>
  );
}

function TeamsValue({ teams }: { teams: Team[] }) {
  return (
    <>
      {teams.length ? (
        teams.slice(0, 3).map((t) => <TeamIcon key={t.id} team={t} />)
      ) : (
        <UsersRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span>
        {teams.length === 1
          ? teams[0]?.name
          : teams.length
            ? `${teams.length} teams`
            : "Private team"}
      </span>
    </>
  );
}

function LabelsValue({ labels }: { labels: Label[] }) {
  if (!labels.length)
    return (
      <>
        <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="text-muted-foreground">Add label</span>
      </>
    );
  return labels.map((l) => (
    <span key={l.id} className="flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="size-2 rounded-full"
        style={{ backgroundColor: l.color }}
      />
      {l.name}
    </span>
  ));
}

/** "Blocked by" and "Blocking" rows: linked projects, each removable, plus a picker to add. */
export function DependencyRows({ project, canEdit }: { project: SyncedProject; canEdit: boolean }) {
  const ws = project.workspaceId;
  const projects = useProjects(ws);
  const { blockedBy, blocking } = useProjectDependencies(project.id);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const others = projects.filter((p) => p.id !== project.id);

  const section = (kind: "blockedBy" | "blocking") => {
    const deps = kind === "blockedBy" ? blockedBy : blocking;
    const linked = deps.map((d) => ({
      dep: d,
      other: byId.get(kind === "blockedBy" ? d.blockedById : d.projectId),
    }));
    const label = kind === "blockedBy" ? "Blocked by" : "Blocking";
    const selected = linked.flatMap((l) => (l.other ? [l.other.id] : []));
    const onChange = (ids: string[]) => {
      for (const id of ids.filter((i) => !selected.includes(i)))
        void (
          kind === "blockedBy"
            ? createProjectDependency(ws, project.id, id)
            : createProjectDependency(ws, id, project.id)
        ).catch(ignore);
      for (const l of linked)
        if (l.other && !ids.includes(l.other.id))
          void deleteProjectDependency(ws, l.dep.id).catch(ignore);
    };
    return (
      <Row label={label}>
        <div className="flex flex-col gap-0.5">
          {linked.map(({ dep, other }) => (
            <div key={dep.id} className="group flex h-7 items-center gap-2 px-1.5 text-[13px]">
              {other ? (
                <ProjectIcon project={other} className="size-3.5" />
              ) : (
                <span className="size-3.5" />
              )}
              <span className="truncate font-medium">{other?.name ?? "Another project"}</span>
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Remove ${label.toLowerCase()} ${other?.name ?? "project"}`}
                  onClick={() => void deleteProjectDependency(ws, dep.id).catch(ignore)}
                  className="ml-auto flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent focus-visible:opacity-100"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          {canEdit && (
            <DependenciesPicker projects={others} value={selected} onChange={onChange}>
              <RowButton
                aria-label={`Add ${label.toLowerCase()}`}
                className="text-muted-foreground"
              >
                <span>Add project…</span>
              </RowButton>
            </DependenciesPicker>
          )}
          {!canEdit && linked.length === 0 && (
            <span className="px-1.5 text-[13px] text-muted-foreground">None</span>
          )}
        </div>
      </Row>
    );
  };
  return (
    <>
      {section("blockedBy")}
      {section("blocking")}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-start gap-2">
      <dt className="pt-1.5 text-[12px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Chip({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border bg-background px-2.5 text-[12px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none data-[state=open]:bg-accent [&>span]:truncate",
        className,
      )}
      {...props}
    />
  );
}

function RowButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none data-[state=open]:bg-accent [&>span]:truncate",
        className,
      )}
      {...props}
    />
  );
}
