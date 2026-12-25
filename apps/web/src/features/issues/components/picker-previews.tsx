/**
 * Hover cards for picker rows: what a label, status, project or team is before you pick it.
 * Each card reads the store itself and is mounted only while it's shown, so the counts cost
 * nothing while the picker is closed.
 */
import {
  PROJECT_STATUSES,
  type SyncedLabel,
  type SyncedProject,
  type SyncedTeam,
  type SyncedWorkflowState,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { Building2, Copy, Users } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { issuesStore } from "../data/store.ts";
import { STATE_TYPE_LABELS } from "../lib/display.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
import { ProjectIcon, ProjectStatusIcon } from "./project-bits.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function PreviewCard({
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
function useIssueCount(field: "stateId" | "projectId", id: string) {
  const issues = useSelector(issuesStore, (s) => s.issues);
  return useMemo(() => issues.filter((i) => i[field] === id).length, [issues, field, id]);
}

export function LabelPreview({
  label,
  title,
}: {
  label: Pick<SyncedLabel, "id" | "color"> & Partial<Pick<SyncedLabel, "teamId" | "description">>;
  title: string;
}) {
  const joins = useSelector(issuesStore, (s) => s.issueLabels);
  const issues = useSelector(issuesStore, (s) => s.issues);
  const team = useSelector(issuesStore, (s) => s.teams.find((t) => t.id === label.teamId));
  const count = useMemo(() => {
    const live = new Set(issues.map((i) => i.id));
    return joins.filter((j) => j.labelId === label.id && live.has(j.issueId)).length;
  }, [joins, issues, label.id]);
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
