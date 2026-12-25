/**
 * Property pickers: a popover with a searchable command list, used by the issue detail sidebar,
 * the create dialog pills and inline cells. The trigger is the caller's element (asChild).
 */
import {
  ESTIMATES,
  PRIORITIES,
  type Priority,
  type SyncedIssue,
  type SyncedLabel,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedTeam,
  type SyncedUser,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { Box, Check, CircleDashed, Diamond, Triangle, UserRound } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { pickableUsers } from "../data/hooks.ts";
import { toIsoDate } from "../lib/format.ts";
import { orderedStates } from "../lib/view.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
import { ProjectIcon } from "./project-bits.tsx";

type Option = { value: string; label: string; icon?: ReactNode; keywords?: string[] };

export type { Option as PickerOption };

export function OptionPicker({
  children,
  label,
  options,
  selected,
  onSelect,
  multiple,
  align = "start",
}: {
  children: ReactElement;
  /** Placeholder of the search box and its accessible name. */
  label: string;
  options: Option[];
  selected: string[];
  onSelect: (value: string) => void;
  multiple?: boolean;
  align?: "start" | "end" | "center";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-0">
        <Command>
          <CommandInput placeholder={`${label}…`} aria-label={label} className="h-9 text-[13px]" />
          <CommandList>
            <CommandEmpty className="py-4 text-center text-[13px] text-muted-foreground">
              No results
            </CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const isSelected = selected.includes(o.value);
                return (
                  <CommandItem
                    key={o.value}
                    value={`${o.label} ${o.value}`}
                    keywords={o.keywords}
                    onSelect={() => {
                      onSelect(o.value);
                      if (!multiple) setOpen(false);
                    }}
                    className="gap-2 text-[13px]"
                  >
                    {multiple && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-3.5 items-center justify-center rounded-[4px] border",
                          isSelected && "border-primary bg-primary text-primary-foreground",
                        )}
                      >
                        {isSelected && <Check className="size-2.5 text-primary-foreground" />}
                      </span>
                    )}
                    {o.icon}
                    <span className="truncate">{o.label}</span>
                    {!multiple && isSelected && (
                      <Check className="ml-auto size-3.5" aria-hidden="true" />
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function StatusPicker({
  states,
  value,
  onChange,
  children,
}: {
  states: SyncedWorkflowState[];
  value: string | null;
  onChange: (stateId: string) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Change status"
      selected={value ? [value] : []}
      onSelect={onChange}
      options={orderedStates(states).map((s) => ({
        value: s.id,
        label: s.name,
        icon: <StateIcon state={s} states={states} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function PriorityPicker({
  value,
  onChange,
  children,
}: {
  value: Priority;
  onChange: (p: Priority) => void;
  children: ReactElement;
}) {
  // Menu order puts urgent first and "No priority" first, like Linear.
  const order = [0, 1, 2, 3, 4] as const;
  return (
    <OptionPicker
      label="Set priority"
      selected={[String(value)]}
      onSelect={(v) => onChange(Number(v) as Priority)}
      options={order.map((p) => ({
        value: String(p),
        label: PRIORITIES[p].label,
        icon: <PriorityIcon level={p} className="text-muted-foreground" />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

export function AssigneePicker({
  users,
  value,
  onChange,
  children,
}: {
  users: SyncedUser[];
  value: string | null;
  onChange: (userId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Assign to"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        {
          value: "none",
          label: "No assignee",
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

export function LabelsPicker({
  labels,
  value,
  onChange,
  children,
}: {
  labels: (Pick<SyncedLabel, "id" | "name" | "color"> &
    Partial<Pick<SyncedLabel, "parentId" | "isGroup" | "archivedAt">>)[];
  value: string[];
  onChange: (labelIds: string[]) => void;
  children: ReactElement;
}) {
  const byId = new Map(labels.map((l) => [l.id, l]));
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;
  return (
    <OptionPicker
      label="Add labels"
      multiple
      selected={value}
      onSelect={(id) => {
        if (value.includes(id)) return onChange(value.filter((v) => v !== id));
        // One label per group: picking another label of the same group replaces it.
        const group = parentOf(id);
        onChange([...value.filter((v) => !group || parentOf(v) !== group), id]);
      }}
      // Groups hold labels; they're never applied themselves. Archived labels are offered only
      // where they're already applied, so they can still be taken off.
      options={labels
        .filter((l) => !l.isGroup && (!l.archivedAt || value.includes(l.id)))
        .map((l) => ({
          value: l.id,
          label: l.parentId ? `${byId.get(l.parentId)?.name ?? ""} › ${l.name}` : l.name,
          icon: (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: l.color }}
            />
          ),
        }))}
    >
      {children}
    </OptionPicker>
  );
}

export function EstimatePicker({
  value,
  onChange,
  children,
}: {
  value: number | null;
  onChange: (estimate: number | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set estimate"
      selected={[value === null ? "none" : String(value)]}
      onSelect={(v) => onChange(v === "none" ? null : Number(v))}
      options={[
        {
          value: "none",
          label: "No estimate",
          icon: <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        },
        ...ESTIMATES.filter((e) => e > 0).map((e) => ({
          value: String(e),
          label: `${e} ${e === 1 ? "point" : "points"}`,
          icon: <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function TeamPicker({
  teams,
  value,
  onChange,
  children,
}: {
  teams: SyncedTeam[];
  value: string;
  onChange: (teamId: string) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Move to team"
      selected={[value]}
      onSelect={onChange}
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

export function ParentPicker({
  issues,
  teamKey,
  value,
  onChange,
  children,
}: {
  issues: SyncedIssue[];
  teamKey: string;
  value: string | null;
  onChange: (parentId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set parent issue"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        { value: "none", label: "No parent" },
        ...issues.map((i) => ({
          value: i.id,
          label: `${teamKey}-${i.number} ${i.title}`,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

/** Projects the issue can join: those shared with its team. */
export function ProjectPicker({
  projects,
  value,
  onChange,
  children,
}: {
  projects: SyncedProject[];
  value: string | null;
  onChange: (projectId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Add to project"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        {
          value: "none",
          label: "No project",
          icon: <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        },
        ...projects.map((p) => ({
          value: p.id,
          label: p.name,
          icon: <ProjectIcon project={p} className="size-3.5" />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

export function MilestonePicker({
  milestones,
  value,
  onChange,
  children,
}: {
  milestones: SyncedMilestone[];
  value: string | null;
  onChange: (milestoneId: string | null) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set milestone"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        { value: "none", label: "No milestone" },
        ...milestones.map((m) => ({
          value: m.id,
          label: m.name,
          icon: <Diamond className="size-3.5 text-muted-foreground" aria-hidden="true" />,
        })),
      ]}
    >
      {children}
    </OptionPicker>
  );
}

const QUICK_DATES: { label: string; days: number }[] = [
  { label: "Today", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "In one week", days: 7 },
  { label: "In two weeks", days: 14 },
];

export function DueDatePicker({
  value,
  onChange,
  children,
}: {
  value: string | null;
  onChange: (dueDate: string | null) => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const set = (v: string | null) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1">
        {QUICK_DATES.map((q) => (
          <button
            key={q.label}
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            onClick={() => set(toIsoDate(new Date(Date.now() + q.days * 86_400_000)))}
          >
            {q.label}
          </button>
        ))}
        <div className="mt-1 border-t px-2 pt-2 pb-1.5">
          <Label htmlFor="due-date-input" className="mb-1.5 text-xs text-muted-foreground">
            Custom date
          </Label>
          <Input
            id="due-date-input"
            type="date"
            className="h-8 text-[13px]"
            value={value ?? ""}
            onChange={(e) => e.target.value && set(e.target.value)}
          />
        </div>
        {value && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full justify-start px-2 text-[13px] font-normal text-destructive hover:text-destructive"
            onClick={() => set(null)}
          >
            Remove due date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
