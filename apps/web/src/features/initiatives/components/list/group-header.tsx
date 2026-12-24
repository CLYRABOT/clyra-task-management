/** A group's heading: collapse toggle, what the group is (with its icon) and how many it holds. */
import {
  INITIATIVE_STATUSES,
  type InitiativeStatus,
  PRIORITIES,
  type Priority,
  type ProjectHealth,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { ChevronRight, CircleDashed } from "lucide-react";
import type { ReactNode } from "react";
import { TeamIcon } from "#/features/issues/index.ts";
import { HealthIcon, healthLabel } from "#/features/projects/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { Grouping } from "../../model/view-config.ts";
import { InitiativeStatusIcon } from "../initiative-bits.tsx";

const NONE_LABEL: Record<Exclude<Grouping, "none">, string> = {
  team: "No team",
  owner: "No owner",
  health: "No updates",
  status: "No status",
  priority: "No priority",
  label: "No label",
};

function groupLabel(
  grouping: Exclude<Grouping, "none">,
  value: string | null,
  lookups: InitiativeLookups,
): { icon: ReactNode; label: string } {
  const none = {
    icon: <CircleDashed className="size-3.5" aria-hidden="true" />,
    label: NONE_LABEL[grouping],
  };
  if (value === null) return none;
  switch (grouping) {
    case "status":
      return {
        icon: <InitiativeStatusIcon status={value as InitiativeStatus} />,
        label: INITIATIVE_STATUSES.find((s) => s.id === value)?.label ?? value,
      };
    case "priority": {
      const level = Number(value) as Priority;
      return {
        icon: <PriorityIcon level={level} className="text-muted-foreground" />,
        label: PRIORITIES[level]?.label ?? value,
      };
    }
    case "health":
      return {
        icon: <HealthIcon health={value as ProjectHealth} />,
        label: healthLabel(value as ProjectHealth),
      };
    case "owner": {
      const user = lookups.userById.get(value);
      return user
        ? {
            icon: (
              <UserAvatar id={user.id} name={user.name} image={user.image} className="size-4" />
            ),
            label: user.name,
          }
        : { ...none, label: "Unknown" };
    }
    case "team": {
      const team = lookups.teamById.get(value);
      return team
        ? { icon: <TeamIcon team={team} />, label: team.name }
        : { ...none, label: "Unknown" };
    }
    case "label": {
      const label = lookups.labelById.get(value);
      return label
        ? {
            icon: (
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ background: label.color }}
              />
            ),
            label: label.name,
          }
        : { ...none, label: "Unknown" };
    }
  }
}

export function GroupHeader({
  grouping,
  value,
  count,
  collapsed,
  onToggle,
  lookups,
  headingId,
}: {
  grouping: Exclude<Grouping, "none">;
  value: string | null;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  lookups: InitiativeLookups;
  headingId: string;
}) {
  const { icon, label } = groupLabel(grouping, value, lookups);
  return (
    <h2 id={headingId} className="sticky top-9 z-[5] bg-background">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="flex h-9 w-full items-center gap-2 bg-subtle pr-4 pl-3 text-left text-[13px] font-medium outline-none hover:bg-accent/60 focus-visible:bg-accent/60 md:pl-4"
      >
        <ChevronRight
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            !collapsed && "rotate-90",
          )}
          aria-hidden="true"
        />
        <span className="flex size-4 items-center justify-center text-muted-foreground">
          {icon}
        </span>
        {label}
        <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
      </button>
    </h2>
  );
}
