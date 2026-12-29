/** The create-project dialog's property pickers, each with its pill or button trigger. */
import { type PlannedDate, PRIORITIES, PROJECT_STATUSES, type Priority } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { CalendarClock, CalendarPlus, Link2, Tag, UserRound, Users } from "lucide-react";
import {
  createProjectLabel,
  Pill,
  PriorityPicker,
  ProjectStatusIcon,
  TeamIcon,
  type useActiveTeams,
  type useProjectLabels,
  type useProjects,
  type useUsers,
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
import type { CreateProjectFormApi, CreateProjectValues } from "./use-create-project-form.ts";

type Team = ReturnType<typeof useActiveTeams>[number];
type User = ReturnType<typeof useUsers>[number];
type Label = ReturnType<typeof useProjectLabels>[number];
type Project = ReturnType<typeof useProjects>[number];

export function TeamsField({
  teams,
  value,
  onChange,
}: {
  teams: Team[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const chosen = teams.filter((t) => value.includes(t.id));
  return (
    <TeamsPicker teams={teams} value={value} onChange={onChange}>
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="h-6 gap-1.5 px-1.5 text-[12px] font-medium"
        aria-label={`Teams: ${chosen.map((t) => t.name).join(", ")}`}
      >
        <span className="flex -space-x-1">
          {chosen.slice(0, 3).map((t) => (
            <TeamIcon key={t.id} team={t} className="size-3.5 text-[8px] ring-1 ring-background" />
          ))}
        </span>
        {chosen.length === 1 ? chosen[0]?.key : `${chosen.length} teams`}
      </Button>
    </TeamsPicker>
  );
}

/** Status through dependencies, in the order they sit under the name. */
export function PropertyPills({
  form,
  v,
  workspaceId,
  users,
  labels,
  projects,
}: {
  form: CreateProjectFormApi;
  v: CreateProjectValues;
  workspaceId: string;
  users: User[];
  labels: Label[];
  projects: Project[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-6 pt-4">
      <StatusField value={v.status} onChange={(s) => form.setFieldValue("status", s)} />
      <PriorityField
        value={v.priority as Priority}
        onChange={(p) => form.setFieldValue("priority", p)}
      />
      <LeadField
        users={users}
        value={v.leadId}
        onChange={(id) => form.setFieldValue("leadId", id)}
      />
      <MembersField
        users={users}
        value={v.memberIds}
        onChange={(ids) => form.setFieldValue("memberIds", ids)}
      />
      <DateField
        kind="start"
        value={v.startDate}
        onChange={(d) => form.setFieldValue("startDate", d)}
      />
      <DateField
        kind="target"
        value={v.targetDate}
        onChange={(d) => form.setFieldValue("targetDate", d)}
      />
      <LabelsField
        labels={labels}
        value={v.labelIds}
        onChange={(ids) => form.setFieldValue("labelIds", ids)}
        onCreate={(name, color) => createProjectLabel(workspaceId, { name, color })}
      />
      <DependenciesField
        projects={projects}
        value={v.blockedByIds}
        onChange={(ids) => form.setFieldValue("blockedByIds", ids)}
      />
    </div>
  );
}

type Status = CreateProjectValues["status"];

function StatusField({ value, onChange }: { value: Status; onChange: (s: Status) => void }) {
  const status = PROJECT_STATUSES.find((s) => s.id === value) ?? PROJECT_STATUSES[0];
  return (
    <ProjectStatusPicker value={value} onChange={onChange}>
      <Pill aria-label={`Status: ${status.label}`}>
        <ProjectStatusIcon status={value} />
        {status.label}
      </Pill>
    </ProjectStatusPicker>
  );
}

function PriorityField({ value, onChange }: { value: Priority; onChange: (p: Priority) => void }) {
  return (
    <PriorityPicker value={value} onChange={onChange}>
      <Pill aria-label={`Priority: ${PRIORITIES[value]?.label}`}>
        <PriorityIcon level={value} className="text-muted-foreground" />
        {PRIORITIES[value]?.label}
      </Pill>
    </PriorityPicker>
  );
}

function LeadField({
  users,
  value,
  onChange,
}: {
  users: User[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const lead = users.find((u) => u.id === value);
  return (
    <LeadPicker users={users} value={value} onChange={onChange}>
      <Pill aria-label={`Lead: ${lead?.name ?? "None"}`}>
        {lead ? (
          <UserAvatar id={lead.id} name={lead.name} image={lead.image} className="size-4" />
        ) : (
          <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
        )}
        {lead?.name ?? "Lead"}
      </Pill>
    </LeadPicker>
  );
}

function MembersField({
  users,
  value,
  onChange,
}: {
  users: User[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const members = users.filter((u) => value.includes(u.id));
  return (
    <MembersPicker users={users} value={value} onChange={onChange}>
      <Pill aria-label="Members">
        {members.length ? (
          <span className="flex -space-x-1">
            {members.slice(0, 3).map((u) => (
              <UserAvatar
                key={u.id}
                id={u.id}
                name={u.name}
                image={u.image}
                className="size-4 ring-1 ring-background"
              />
            ))}
          </span>
        ) : (
          <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
        )}
        {members.length === 0
          ? "Members"
          : members.length === 1
            ? members[0]?.name
            : `${members.length} members`}
      </Pill>
    </MembersPicker>
  );
}

const DATE_FIELDS = {
  start: { label: "Start date", placeholder: "Start", Icon: CalendarPlus },
  target: { label: "Target date", placeholder: "Target", Icon: CalendarClock },
};

function DateField({
  kind,
  value,
  onChange,
}: {
  kind: keyof typeof DATE_FIELDS;
  value: PlannedDate | null;
  onChange: (d: PlannedDate | null) => void;
}) {
  const { label, placeholder, Icon } = DATE_FIELDS[kind];
  return (
    <PlannedDatePicker label={label} value={value} onChange={onChange}>
      <Pill aria-label={`${label}: ${formatPlanned(value) ?? "None"}`}>
        <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {formatPlanned(value) ?? placeholder}
      </Pill>
    </PlannedDatePicker>
  );
}

function LabelsField({
  labels,
  value,
  onChange,
  onCreate,
}: {
  labels: Label[];
  value: string[];
  onChange: (ids: string[]) => void;
  onCreate: Parameters<typeof ProjectLabelsPicker>[0]["onCreate"];
}) {
  const chosen = labels.filter((l) => value.includes(l.id));
  return (
    <ProjectLabelsPicker labels={labels} value={value} onChange={onChange} onCreate={onCreate}>
      <Pill aria-label="Labels">
        {chosen.length ? (
          <span className="flex -space-x-0.5">
            {chosen.map((l) => (
              <span
                key={l.id}
                aria-hidden="true"
                className="size-2 rounded-full ring-1 ring-background"
                style={{ backgroundColor: l.color }}
              />
            ))}
          </span>
        ) : (
          <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
        )}
        {chosen.length === 0
          ? "Labels"
          : chosen.length === 1
            ? chosen[0]?.name
            : `${chosen.length} labels`}
      </Pill>
    </ProjectLabelsPicker>
  );
}

function DependenciesField({
  projects,
  value,
  onChange,
}: {
  projects: Project[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const blockers = projects.filter((p) => value.includes(p.id));
  return (
    <DependenciesPicker projects={projects} value={value} onChange={onChange}>
      <Pill aria-label="Dependencies">
        <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {blockers.length === 0
          ? "Dependencies"
          : blockers.length === 1
            ? `Blocked by ${blockers[0]?.name}`
            : `Blocked by ${blockers.length}`}
      </Pill>
    </DependenciesPicker>
  );
}
