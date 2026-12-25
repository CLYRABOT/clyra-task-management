/** Small pieces shared by the initiative screens: icon, status glyph and picker, progress. */
import {
  INITIATIVE_STATUSES,
  type InitiativeStatus,
  type ProjectStatus,
  type SyncedInitiative,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Box, Target } from "lucide-react";
import type { ReactElement } from "react";
import {
  OptionPicker,
  PreviewCard,
  ProjectIcon,
  ProjectStatusIcon,
  plural,
  useInitiativeLinks,
  useInitiativeProjectIds,
} from "#/features/issues/index.ts";

/** An initiative's icon: its own (emoji or icon), or a target. */
export function InitiativeIcon({
  initiative,
  className,
}: {
  initiative: Pick<SyncedInitiative, "icon" | "color">;
  className?: string;
}) {
  if (initiative.icon) return <ProjectIcon project={initiative} className={className} />;
  return (
    <Target
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      style={{ color: initiative.color ?? "var(--muted-foreground)" }}
    />
  );
}

// Same glyphs as projects: Proposed is the dashed circle, Active fills with progress.
const AS_PROJECT: Record<InitiativeStatus, ProjectStatus> = {
  proposed: "backlog",
  planned: "planned",
  active: "started",
  completed: "completed",
  canceled: "canceled",
};

export function InitiativeStatusIcon({
  status,
  progress,
  className,
}: {
  status: InitiativeStatus;
  progress?: number;
  className?: string;
}) {
  return (
    <ProjectStatusIcon status={AS_PROJECT[status]} progress={progress} className={className} />
  );
}

export const statusLabel = (s: InitiativeStatus) =>
  INITIATIVE_STATUSES.find((x) => x.id === s)?.label ?? s;

export function InitiativeStatusPicker({
  value,
  onChange,
  children,
}: {
  value: InitiativeStatus;
  onChange: (status: InitiativeStatus) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Change status"
      selected={[value]}
      onSelect={(v) => onChange(v as InitiativeStatus)}
      options={INITIATIVE_STATUSES.map((s) => ({
        value: s.id,
        label: s.label,
        icon: <InitiativeStatusIcon status={s.id} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}

/** Issue counts summed over projects (each counted once), for an initiative's progress. */
export function sumProgress(
  projectIds: Iterable<string>,
  byProject: Map<string, { total: number; done: number }>,
): { total: number; done: number; ratio: number } {
  let total = 0;
  let done = 0;
  for (const id of projectIds) {
    const p = byProject.get(id);
    if (!p) continue;
    total += p.total;
    done += p.done;
  }
  return { total, done, ratio: total ? done / total : 0 };
}

/** The hover card for an initiative row: summary, projects (sub-initiatives included), status. */
export function InitiativePreview({ initiative }: { initiative: SyncedInitiative }) {
  const links = useInitiativeLinks(initiative.workspaceId);
  const projects = useInitiativeProjectIds(links, initiative.id).size;
  return (
    <PreviewCard
      icon={<InitiativeIcon initiative={initiative} className="size-3.5" />}
      title={initiative.name}
      description={initiative.summary}
      stat={
        <>
          <Box className="size-3.5" aria-hidden="true" />
          {plural(projects, "project")}
        </>
      }
      aside={
        <>
          <InitiativeStatusIcon status={initiative.status} />
          {statusLabel(initiative.status)}
        </>
      }
    />
  );
}
