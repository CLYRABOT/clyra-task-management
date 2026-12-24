import {
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
  type SyncedProject,
  type SyncedProjectUpdate,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Kbd } from "@clyra/ui/components/kbd";
import { Link } from "@tanstack/react-router";
import { Box, Plus } from "lucide-react";
import { useMemo } from "react";
import {
  ProjectIcon,
  ProjectStatusIcon,
  TeamIcon,
  useLatestProjectUpdates,
  useProjectProgress,
  useProjects,
  useTeamByKey,
  useUsers,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { HealthBadge } from "../components/health.tsx";
import { formatPlanned } from "../components/planned-date-picker.tsx";
import { openCreateProject } from "../ui-store.ts";

/** The workspace's projects, or one team's when `teamKey` is given. */
export function ProjectsPage({ teamKey }: { teamKey?: string }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey ?? "");
  const all = useProjects(workspace.id);
  const projects = useMemo(
    () => (team ? all.filter((p) => p.teamIds.includes(team.id)) : all),
    [all, team],
  );
  const progress = useProjectProgress(workspace.id);
  const latest = useLatestProjectUpdates(workspace.id);
  const users = useUsers(workspace.id);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const create = () => openCreateProject(team?.id ?? null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          projects.length > 0 && (
            <Button size="xs" variant="outline" className="h-7 gap-1.5" onClick={create}>
              <Plus className="size-3.5" aria-hidden="true" />
              New project
            </Button>
          )
        }
      >
        {team && (
          <>
            <TeamIcon team={team} />
            <span className="font-medium">{team.name}</span>
            <span className="text-muted-foreground">›</span>
          </>
        )}
        <h1 className="font-medium">Projects</h1>
        {!team && <FavoriteButton target={{ kind: "page", view: "projects" }} />}
      </PageHeader>

      {projects.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle shadow-xs">
            <Box className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="max-w-sm">
            <h2 className="text-sm font-semibold">Projects</h2>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              Projects are larger units of work with a clear outcome, such as a new feature you want
              to ship. They can be shared across multiple teams and are made up of issues and
              optional milestones.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button size="sm" className="h-8" onClick={create}>
              Create new project
            </Button>
            <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
              <Kbd>N</Kbd>
              then
              <Kbd>P</Kbd>
            </span>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="sticky top-0 z-10 hidden h-9 items-center gap-4 border-b bg-background px-4 text-[12px] text-muted-foreground md:flex md:px-6">
            <span className="flex-1">Name</span>
            <span className="w-24">Health</span>
            <span className="w-16">Priority</span>
            <span className="w-12">Lead</span>
            <span className="w-24">Target date</span>
            <span className="w-28">Status</span>
          </div>
          <ul aria-label="Projects">
            {projects.map((p) => (
              <ProjectRow
                key={p.id}
                project={p}
                lead={p.leadId ? userById.get(p.leadId) : undefined}
                progress={progress.get(p.id)}
                update={latest.get(p.id)}
                workspaceKey={workspace.urlKey}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ProjectRow({
  project,
  lead,
  progress,
  update,
  workspaceKey,
}: {
  project: SyncedProject;
  lead: { name: string; image: string | null } | undefined;
  progress: { total: number; done: number } | undefined;
  update: SyncedProjectUpdate | undefined;
  workspaceKey: string;
}) {
  const status = PROJECT_STATUSES.find((s) => s.id === project.status);
  const ratio = progress?.total ? progress.done / progress.total : 0;
  const priority = project.priority as Priority;
  return (
    <li>
      <Link
        to="/$workspace/project/$projectId"
        params={{ workspace: workspaceKey, projectId: project.id }}
        className="flex h-11 items-center gap-4 border-b px-4 text-[13px] outline-none hover:bg-accent/40 focus-visible:bg-accent/40 md:px-6"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <ProjectIcon project={project} />
          <span className="truncate font-medium">{project.name}</span>
          {project.summary && (
            <span className="hidden truncate text-muted-foreground lg:inline">
              {project.summary}
            </span>
          )}
        </span>
        <span className="hidden w-24 md:block">
          {update ? (
            <HealthBadge health={update.health} />
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </span>
        <span className="hidden w-16 md:block" title={PRIORITIES[priority]?.label}>
          <PriorityIcon level={priority} className="text-muted-foreground" />
          <span className="sr-only">{PRIORITIES[priority]?.label}</span>
        </span>
        <span className="hidden w-12 md:block">
          {lead ? (
            <UserAvatar
              id={project.leadId}
              name={lead.name}
              image={lead.image}
              className="size-5"
            />
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </span>
        <span className="hidden w-24 truncate text-muted-foreground md:block">
          {project.targetDate && project.targetDateResolution
            ? formatPlanned({ date: project.targetDate, resolution: project.targetDateResolution })
            : "—"}
        </span>
        <span className="flex w-28 items-center gap-2">
          <ProjectStatusIcon status={project.status} progress={ratio} />
          <span className="truncate text-muted-foreground">
            {project.status === "started" ? `${Math.round(ratio * 100)}%` : status?.label}
          </span>
        </span>
      </Link>
    </li>
  );
}
