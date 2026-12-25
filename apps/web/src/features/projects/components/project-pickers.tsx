/** Pickers for project properties, built on the issue pickers' searchable popover. */
import {
  PROJECT_STATUSES,
  type ProjectStatus,
  type SyncedProject,
  type SyncedProjectLabel,
  type SyncedTeam,
  type SyncedUser,
} from "@clyra/domain";
import {
  Picker,
  PickerContent,
  PickerCreate,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
} from "@clyra/ui/composition/picker";
import { UserRound } from "lucide-react";
import type { ReactElement } from "react";
import {
  OptionPicker,
  PROJECT_COLORS,
  ProjectIcon,
  ProjectLabelPreview,
  ProjectPreview,
  ProjectStatusIcon,
  pickableUsers,
  TeamIcon,
  TeamPreview,
  UserCard,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";

const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id];

export function ProjectStatusPicker({
  value,
  onChange,
  children,
}: {
  value: ProjectStatus;
  onChange: (status: ProjectStatus) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Change status"
      selected={[value]}
      onSelect={(v) => onChange(v as ProjectStatus)}
      options={PROJECT_STATUSES.map((s) => ({
        value: s.id,
        label: s.label,
        icon: <ProjectStatusIcon status={s.id} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function TeamsPicker({
  teams,
  value,
  onChange,
  children,
}: {
  teams: SyncedTeam[];
  value: string[];
  onChange: (teamIds: string[]) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Add teams"
      multiple
      selected={value}
      // A project keeps at least one team.
      onSelect={(id) => {
        const next = toggle(value, id);
        if (next.length) onChange(next);
      }}
      options={teams.map((t) => ({
        value: t.id,
        label: t.name,
        keywords: [t.key],
        icon: <TeamIcon team={t} />,
        preview: <TeamPreview team={t} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function LeadPicker({
  users,
  value,
  onChange,
  children,
  label = "Set project lead",
  noneLabel = "No lead",
}: {
  label?: string;
  noneLabel?: string;
  users: SyncedUser[];
  value: string | null;
  onChange: (userId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label={label}
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        {
          value: "none",
          label: noneLabel,
          icon: <UserRound className="size-4 text-muted-foreground" aria-hidden="true" />,
        },
        ...pickableUsers(users, [value]).map((u) => ({
          value: u.id,
          label: u.name,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
          preview: <UserCard user={u} />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function MembersPicker({
  users,
  value,
  onChange,
  children,
}: {
  users: SyncedUser[];
  value: string[];
  onChange: (userIds: string[]) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Add members"
      multiple
      selected={value}
      onSelect={(id) => onChange(toggle(value, id))}
      options={pickableUsers(users, value).map((u) => ({
        value: u.id,
        label: u.name,
        icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
        preview: <UserCard user={u} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function DependenciesPicker({
  projects,
  value,
  onChange,
  children,
}: {
  projects: SyncedProject[];
  value: string[];
  onChange: (projectIds: string[]) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Blocked by…"
      multiple
      selected={value}
      onSelect={(id) => onChange(toggle(value, id))}
      options={projects.map((p) => ({
        value: p.id,
        label: p.name,
        icon: <ProjectIcon project={p} className="size-3.5" />,
        preview: <ProjectPreview project={p} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

/** Project labels, with "Create label" for a name that doesn't exist yet. */
export function ProjectLabelsPicker({
  labels,
  value,
  onChange,
  onCreate,
  children,
}: {
  labels: SyncedProjectLabel[];
  value: string[];
  onChange: (labelIds: string[]) => void;
  onCreate: (name: string, color: string) => SyncedProjectLabel;
  children: ReactElement;
}) {
  return (
    <Picker multiple value={value}>
      <PickerTrigger asChild tooltip="Add labels">
        {children}
      </PickerTrigger>
      <PickerContent label="Add labels" className="w-60">
        <PickerSearch placeholder="Add labels…" />
        <PickerList>
          <PickerEmpty>
            {labels.length ? "No matching labels" : "Type to create a label"}
          </PickerEmpty>
          {labels.map((l) => (
            <PickerItem
              key={l.id}
              value={l.id}
              textValue={l.name}
              onSelect={(id) => onChange(toggle(value, id))}
              preview={<ProjectLabelPreview label={l} />}
              previewClassName="w-72 p-0"
              icon={
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
              }
            >
              {l.name}
            </PickerItem>
          ))}
          <PickerCreate
            onCreate={(name) => {
              const color =
                PROJECT_COLORS[(labels.length + 2) % PROJECT_COLORS.length] ?? "#6B7280";
              onChange([...value, onCreate(name, color).id]);
            }}
          >
            Create label
          </PickerCreate>
        </PickerList>
      </PickerContent>
    </Picker>
  );
}
