/** Cell contents for the initiatives list, one small component per property. */
import { PRIORITIES, type Priority } from "@clyra/domain";
import { Box, CircleDashed } from "lucide-react";
import { ProjectIcon, TeamIcon } from "#/features/issues/index.ts";
import { formatPlanned, HealthBadge } from "#/features/projects/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import type { InitiativeFacts } from "../../model/facts.ts";
import { InitiativeStatusIcon, statusLabel } from "../initiative-bits.tsx";

type CellProps = { facts: InitiativeFacts; lookups: InitiativeLookups };

const muted = "truncate text-muted-foreground";

export function PriorityCell({ facts }: CellProps) {
  const level = facts.initiative.priority as Priority;
  const label = PRIORITIES[level]?.label ?? "No priority";
  return (
    <span role="img" aria-label={`Priority: ${label}`} title={label}>
      <PriorityIcon level={level} className="text-muted-foreground" />
    </span>
  );
}

export function OwnerCell({ facts, lookups }: CellProps) {
  const owner = facts.initiative.ownerId
    ? lookups.userById.get(facts.initiative.ownerId)
    : undefined;
  if (!owner) return null;
  return (
    <span title={owner.name}>
      <UserAvatar id={owner.id} name={owner.name} image={owner.image} className="size-5" />
      <span className="sr-only">Owner: {owner.name}</span>
    </span>
  );
}

export function StatusCell({ facts }: CellProps) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <InitiativeStatusIcon status={facts.initiative.status} progress={facts.progress} />
      <span className={muted}>{statusLabel(facts.initiative.status)}</span>
    </span>
  );
}

export function TeamsCell({ facts, lookups }: CellProps) {
  const teams = facts.teamIds.flatMap((id) => lookups.teamById.get(id) ?? []);
  if (teams.length === 0) return null;
  const [first] = teams;
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={teams.map((t) => t.name).join(", ")}>
      {teams.slice(0, 3).map((t) => (
        <TeamIcon key={t.id} team={t} />
      ))}
      {teams.length === 1 && first ? (
        <span className={muted}>{first.name}</span>
      ) : (
        <span className="sr-only">{teams.map((t) => t.name).join(", ")}</span>
      )}
      {teams.length > 3 && <span className={muted}>+{teams.length - 3}</span>}
    </span>
  );
}

export function TargetCell({ facts }: CellProps) {
  const { targetDate, targetDateResolution } = facts.initiative;
  if (!targetDate || !targetDateResolution) return null;
  return (
    <span className={muted}>
      {formatPlanned({ date: targetDate, resolution: targetDateResolution })}
    </span>
  );
}

export function ProjectsCell({ facts }: CellProps) {
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Box className="size-3.5 text-primary" aria-hidden="true" />
      <span className="tabular-nums">{facts.projectIds.length}</span>
      <span className="sr-only">projects</span>
    </span>
  );
}

export function HealthCell({ facts }: CellProps) {
  if (facts.health) return <HealthBadge health={facts.health} />;
  return (
    <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <CircleDashed className="size-3.5" aria-hidden="true" />
      <span className="max-md:sr-only">No updates</span>
    </span>
  );
}

export function ActiveProjectsCell({ facts, lookups }: CellProps) {
  const projects = facts.activeProjectIds.flatMap((id) => lookups.projectById.get(id) ?? []);
  if (projects.length === 0) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1"
      title={projects.map((p) => p.name).join(", ")}
    >
      {projects.slice(0, 3).map((p) => (
        <ProjectIcon key={p.id} project={p} className="size-3.5" />
      ))}
      <span className={muted}>
        {projects.length === 1 ? projects[0]?.name : `${projects.length} projects`}
      </span>
    </span>
  );
}

export function LabelsCell({ facts, lookups }: CellProps) {
  const labels = facts.initiative.labelIds.flatMap((id) => lookups.labelById.get(id) ?? []);
  if (labels.length === 0) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      title={labels.map((l) => l.name).join(", ")}
    >
      {labels.slice(0, 2).map((l) => (
        <span
          key={l.id}
          className="inline-flex h-5 min-w-0 items-center gap-1 rounded-full border px-1.5 text-[11px]"
        >
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full"
            style={{ background: l.color }}
          />
          <span className="truncate">{l.name}</span>
        </span>
      ))}
      {labels.length > 2 && <span className={muted}>+{labels.length - 2}</span>}
    </span>
  );
}

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function DateCell({ iso }: { iso: string | null }) {
  if (!iso) return null;
  return (
    <time dateTime={iso} className={muted} title={new Date(iso).toLocaleString()}>
      {shortDate(iso)}
    </time>
  );
}
