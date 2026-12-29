/**
 * Hover cards for picker rows: what an issue, label, status, project, milestone, cycle or team is
 * before you pick it. Each card reads the store itself and is mounted only while it's shown, so
 * the counts cost nothing while the picker is closed.
 */
import {
  addDays,
  cycleName,
  cyclePhase,
  issueIdentifier,
  PROJECT_STATUSES,
  type SyncedCycle,
  type SyncedIssue,
  type SyncedLabel,
  type SyncedMilestone,
  type SyncedProject,
  type SyncedProjectLabel,
  type SyncedTeam,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { useRows } from "@clyra/sync-react";
import { useSelector } from "@tanstack/react-store";
import { Building2, CalendarDays, Copy, Diamond, Users } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { STATE_TYPE_LABELS } from "#/shared/constants/workflow-states.ts";
import { issuesStore } from "../data/store.ts";
import { useSource } from "../data/sync.ts";
import { shortDate } from "../lib/format.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
import { ProjectIcon, ProjectStatusIcon } from "./project-bits.tsx";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The layout every entity card shares: a title row, an optional description, a stat line. */
export function PreviewCard({
  icon,
  title,
  description,
  stat,
  aside,
}: {
  icon: ReactNode;
  title: string;
  description?: string | null;
  stat: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section aria-label={title} className="text-[13px]">
      <div className="px-3 pt-3 pb-2.5">
        <p className="flex items-center gap-2 font-medium">
          {icon}
          <span className="truncate">{title}</span>
        </p>
        {description && (
          <p className="mt-1.5 line-clamp-3 text-muted-foreground text-xs">{description}</p>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 border-t px-3 py-2.5 text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">{stat}</span>
        {aside && <span className="flex min-w-0 items-center gap-1.5 truncate">{aside}</span>}
      </div>
    </section>
  );
}

/** Issues in the replica (which holds no deleted ones) whose `field` is `id`. */
function useIssueCount(field: "stateId" | "projectId" | "milestoneId" | "cycleId", id: string) {
  return useRows(
    useSource<SyncedIssue>("issue"),
    (issues) => issues.filter((i) => i[field] === id).length,
    [field, id],
  );
}

export function LabelPreview({
  label,
  title,
}: {
  label: Pick<SyncedLabel, "id" | "color"> & Partial<Pick<SyncedLabel, "teamId" | "description">>;
  title: string;
}) {
  const joins = useSelector(issuesStore, (s) => s.issueLabels);
  const source = useSource<SyncedIssue>("issue");
  const team = useSelector(issuesStore, (s) => s.teams.find((t) => t.id === label.teamId));
  const count = useRows(
    source,
    () => joins.filter((j) => j.labelId === label.id && source.get(j.issueId)).length,
    [joins, label.id],
  );
  return (
    <PreviewCard
      icon={
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: label.color }}
        />
      }
      title={title}
      description={label.description}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "labeled issue")}
        </>
      }
      aside={
        team ? (
          <>
            <TeamIcon team={team} className="size-3.5" />
            <span className="truncate">{team.name}</span>
          </>
        ) : (
          <>
            <Building2 className="size-3.5" aria-hidden="true" />
            Workspace
          </>
        )
      }
    />
  );
}

export function StatePreview({
  state,
  states,
}: {
  state: SyncedWorkflowState;
  states: SyncedWorkflowState[];
}) {
  const count = useIssueCount("stateId", state.id);
  return (
    <PreviewCard
      icon={<StateIcon state={state} states={states} />}
      title={state.name}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "issue")}
        </>
      }
      aside={STATE_TYPE_LABELS[state.type]}
    />
  );
}

export function ProjectPreview({ project }: { project: SyncedProject }) {
  const count = useIssueCount("projectId", project.id);
  const status = PROJECT_STATUSES.find((s) => s.id === project.status);
  return (
    <PreviewCard
      icon={<ProjectIcon project={project} className="size-3.5" />}
      title={project.name}
      description={project.summary}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "issue")}
        </>
      }
      aside={
        status && (
          <>
            <ProjectStatusIcon status={project.status} />
            {status.label}
          </>
        )
      }
    />
  );
}

export function TeamPreview({ team }: { team: SyncedTeam }) {
  const members = useSelector(
    issuesStore,
    (s) => s.teamMembers.filter((m) => m.teamId === team.id).length,
  );
  return (
    <PreviewCard
      icon={<TeamIcon team={team} className="size-3.5" />}
      title={team.name}
      description={team.description}
      stat={
        <>
          <Users className="size-3.5" aria-hidden="true" />
          {plural(members, "member")}
        </>
      }
      aside={<span className="font-mono text-xs">{team.key}</span>}
    />
  );
}

/** Markdown as one plain line of text: the start of a description, without its markup. */
export const plainText = (md: string | null | undefined) =>
  md
    ?.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || null;

export function IssuePreview({ issue }: { issue: SyncedIssue }) {
  const team = useSelector(issuesStore, (s) => s.teams.find((t) => t.id === issue.teamId));
  const allStates = useSelector(issuesStore, (s) => s.states);
  const assignee = useSelector(issuesStore, (s) => s.users.find((u) => u.id === issue.assigneeId));
  const states = useMemo(
    () => allStates.filter((s) => s.teamId === issue.teamId),
    [allStates, issue.teamId],
  );
  const state = states.find((s) => s.id === issue.stateId);
  return (
    <PreviewCard
      icon={<StateIcon state={state} states={states} className="size-3.5 shrink-0" />}
      title={`${issueIdentifier(team?.key ?? "?", issue.number)} ${issue.title}`}
      description={plainText(issue.description)}
      stat={
        <>
          <PriorityIcon level={issue.priority} className="size-3.5" />
          {state?.name}
        </>
      }
      aside={
        assignee ? (
          <>
            <UserAvatar
              id={assignee.id}
              name={assignee.name}
              image={assignee.image}
              className="size-4"
            />
            <span className="truncate">{assignee.name}</span>
          </>
        ) : (
          "Unassigned"
        )
      }
    />
  );
}

export function MilestonePreview({ milestone }: { milestone: SyncedMilestone }) {
  const count = useIssueCount("milestoneId", milestone.id);
  const project = useSelector(issuesStore, (s) =>
    s.projects.find((p) => p.id === milestone.projectId),
  );
  return (
    <PreviewCard
      icon={<Diamond className="size-3.5 text-muted-foreground" aria-hidden="true" />}
      title={milestone.name}
      description={milestone.description}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "issue")}
        </>
      }
      aside={
        milestone.targetDate ? (
          <>
            <CalendarDays className="size-3.5" aria-hidden="true" />
            {shortDate(milestone.targetDate)}
          </>
        ) : (
          <span className="truncate">{project?.name}</span>
        )
      }
    />
  );
}

const PHASE_LABEL = { current: "Current", upcoming: "Upcoming", past: "Completed" } as const;

export function CyclePreview({ cycle, today }: { cycle: SyncedCycle; today: string }) {
  const count = useIssueCount("cycleId", cycle.id);
  const range = `${shortDate(cycle.startsOn)} – ${shortDate(addDays(cycle.endsOn, -1))}`;
  return (
    <PreviewCard
      icon={<CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />}
      title={cycleName(cycle)}
      description={cycle.description}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "issue")}
        </>
      }
      aside={`${PHASE_LABEL[cyclePhase(cycle, today)]} · ${range}`}
    />
  );
}

/** Project labels tag projects and initiatives alike. */
export function ProjectLabelPreview({ label }: { label: SyncedProjectLabel }) {
  const count = useSelector(
    issuesStore,
    (s) =>
      s.projects.filter((p) => p.labelIds.includes(label.id)).length +
      s.initiatives.filter((i) => i.labelIds.includes(label.id)).length,
  );
  return (
    <PreviewCard
      icon={
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: label.color }}
        />
      }
      title={label.name}
      description={label.description}
      stat={
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          {plural(count, "labeled item")}
        </>
      }
    />
  );
}
