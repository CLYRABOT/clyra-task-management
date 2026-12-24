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
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { Check, Plus, UserRound } from "lucide-react";
import { type ReactElement, useState } from "react";
import {
  OptionPicker,
  PROJECT_COLORS,
  ProjectIcon,
  ProjectStatusIcon,
  pickableUsers,
  TeamIcon,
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
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const name = search.trim();
  const exists = labels.some((l) => l.name.toLowerCase() === name.toLowerCase());
  // Filtered here, not by cmdk, so "Create label" shows beside the matches.
  const shown = labels.filter((l) => l.name.toLowerCase().includes(name.toLowerCase()));
  const canCreate = Boolean(name) && !exists;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSearch("");
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Add labels…"
            aria-label="Add labels"
            className="h-9 text-[13px]"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {shown.length === 0 && !canCreate && (
              <p className="py-4 text-center text-[13px] text-muted-foreground">
                {labels.length ? "No matching labels" : "Type to create a label"}
              </p>
            )}
            <CommandGroup>
              {shown.map((l) => {
                const selected = value.includes(l.id);
                return (
                  <CommandItem
                    key={l.id}
                    value={`${l.name} ${l.id}`}
                    onSelect={() => onChange(toggle(value, l.id))}
                    className="gap-2 text-[13px]"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-3.5 items-center justify-center rounded-[4px] border",
                        selected && "border-primary bg-primary",
                      )}
                    >
                      {selected && <Check className="size-2.5 text-primary-foreground" />}
                    </span>
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: l.color }}
                    />
                    <span className="truncate">{l.name}</span>
                  </CommandItem>
                );
              })}
              {canCreate && (
                <CommandItem
                  value={`create ${name}`}
                  onSelect={() => {
                    const color =
                      PROJECT_COLORS[(labels.length + 2) % PROJECT_COLORS.length] ?? "#6B7280";
                    const label = onCreate(name, color);
                    onChange([...value, label.id]);
                    setSearch("");
                  }}
                  className="gap-2 text-[13px]"
                >
                  <Plus className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">Create label “{name}”</span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
