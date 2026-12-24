/** The Issues tab: the project's issues across its teams, filterable by milestone. */
import type { SyncedProject } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import {
  CrossTeamIssueList,
  openCreateIssue,
  type ProgressCounts,
  useIssueLookups,
  useMilestones,
  useProjectIssues,
} from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { MilestoneIcon } from "./milestones.tsx";

/** `milestone`: a milestone id, "none" for issues without one, or undefined for all. */
export function ProjectIssues({
  project,
  milestone,
  byMilestone,
  canEdit,
}: {
  project: SyncedProject;
  milestone: string | undefined;
  byMilestone: Map<string, ProgressCounts>;
  canEdit: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const all = useProjectIssues(project.id);
  const milestones = useMilestones(project.id);
  const lookups = useIssueLookups(workspace.id);
  const known = milestone === "none" || milestones.some((m) => m.id === milestone);
  const active = known ? milestone : undefined;
  const issues = useMemo(
    () =>
      all
        .filter((i) =>
          active === undefined
            ? true
            : active === "none"
              ? !i.milestoneId
              : i.milestoneId === active,
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [all, active],
  );
  const filters = [
    { id: undefined, label: "All issues", count: all.length },
    ...milestones.map((m) => ({
      id: m.id,
      label: m.name,
      count: all.filter((i) => i.milestoneId === m.id).length,
    })),
    ...(milestones.length
      ? [{ id: "none", label: "No milestone", count: all.filter((i) => !i.milestoneId).length }]
      : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 flex-wrap items-center gap-1 border-b px-4 py-1.5 md:px-5">
        <nav aria-label="Filter by milestone" className="flex flex-wrap items-center gap-1">
          {filters.map((f) => {
            const p = f.id && f.id !== "none" ? byMilestone.get(f.id) : undefined;
            return (
              <Link
                key={f.id ?? "all"}
                to="/$workspace/project/$projectId/issues"
                params={{ workspace: workspace.urlKey, projectId: project.id }}
                search={f.id ? { milestone: f.id } : {}}
                aria-current={active === f.id ? "page" : undefined}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors hover:bg-accent",
                  active === f.id
                    ? "border-border bg-accent text-foreground"
                    : "border-transparent text-muted-foreground",
                )}
              >
                {f.id && f.id !== "none" && (
                  <MilestoneIcon progress={p?.scope ? p.completed / p.scope : 0} />
                )}
                {f.label}
                <span className="text-muted-foreground tabular-nums">{f.count}</span>
              </Link>
            );
          })}
        </nav>
        {canEdit && (
          <Button
            size="xs"
            variant="outline"
            className="ml-auto h-7 gap-1.5"
            aria-label="New issue in this project"
            onClick={() =>
              openCreateIssue({
                teamId: project.teamIds.find((id) => lookups.teams.has(id)),
                projectId: project.id,
                milestoneId: active && active !== "none" ? active : null,
              })
            }
          >
            <Plus className="size-3.5" aria-hidden="true" /> New issue
          </Button>
        )}
      </div>
      {issues.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="text-sm font-medium">No issues here yet</p>
          <p className="max-w-sm text-[13px] text-muted-foreground">
            Create an issue in this project, or add existing ones from an issue's Project field.
          </p>
        </div>
      ) : (
        <CrossTeamIssueList issues={issues} lookups={lookups} workspaceKey={workspace.urlKey} />
      )}
    </div>
  );
}
