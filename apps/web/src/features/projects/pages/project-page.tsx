/** One project: Overview, Activity and Issues tabs, with a details column (⌘/Ctrl I). */
import type { SyncedProject } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { Box, ChevronRight, Ellipsis, Link2, PanelRight, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  deleteProject,
  ProjectIcon,
  SubscribeButton,
  useIssueProgress,
  useProject,
  useProjectIssues,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { copyText } from "#/shared/lib/clipboard.ts";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ProjectActivity } from "../components/project-activity.tsx";
import { ProjectIssues } from "../components/project-issues.tsx";
import { ProjectOverview } from "../components/project-overview.tsx";
import { ProjectSidebar } from "../components/project-sidebar.tsx";
import { UpdateCard } from "../components/project-update.tsx";
import { toggleProjectDetails, useProjectsUi } from "../ui-store.ts";

export type ProjectTab = "overview" | "activity" | "issues";

export function ProjectPage({
  projectId,
  tab,
  milestone,
}: {
  projectId: string;
  tab: ProjectTab;
  milestone?: string;
}) {
  const workspace = useCurrentWorkspace();
  const project = useProject(projectId);
  if (!project) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <Link
            to="/$workspace/projects"
            params={{ workspace: workspace.urlKey }}
            className="font-medium"
          >
            Projects
          </Link>
        </PageHeader>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <Box className="size-6 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-sm font-semibold">Project not found</h1>
          <p className="text-[13px] text-muted-foreground">
            It may have been deleted, or you don't have access to its teams.
          </p>
        </div>
      </div>
    );
  }
  return <ProjectDetail key={project.id} project={project} tab={tab} milestone={milestone} />;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el &&
      (el.isContentEditable ||
        el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.closest("[role=dialog]")),
  );
}

function ProjectDetail({
  project,
  tab,
  milestone,
}: {
  project: SyncedProject;
  tab: ProjectTab;
  milestone?: string;
}) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const issues = useProjectIssues(project.id);
  const progress = useIssueProgress(issues);
  const detailsOpen = useProjectsUi((s) => s.detailsOpen);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canEdit = workspace.role !== "guest";
  const canModerate = workspace.role === "owner" || workspace.role === "admin";
  const showDetails = detailsOpen && tab !== "issues";

  // ⌘/Ctrl I toggles the details column, except while typing (it's italic in the editor).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "i" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey)
        return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      toggleProjectDetails();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const copyLink = () =>
    void copyText(
      `${window.location.origin}/${workspace.urlKey}/project/${project.id}`,
      "Link copied",
    );
  const tabs: { id: ProjectTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "activity", label: "Activity" },
    { id: "issues", label: "Issues", count: issues.length },
  ];
  const to = {
    overview: "/$workspace/project/$projectId",
    activity: "/$workspace/project/$projectId/activity",
    issues: "/$workspace/project/$projectId/issues",
  } as const;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <SubscribeButton target={{ kind: "project", projectId: project.id }} />
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground"
              aria-label="Copy project link"
              title="Copy link"
              onClick={copyLink}
            >
              <Link2 className="size-4" aria-hidden="true" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 text-muted-foreground"
                  aria-label="Project actions"
                >
                  <Ellipsis className="size-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem className="text-[13px]" onSelect={copyLink}>
                  <Link2 aria-hidden="true" /> Copy link
                </DropdownMenuItem>
                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      className="text-[13px]"
                      onSelect={() => setConfirmDelete(true)}
                    >
                      <Trash2 aria-hidden="true" /> Delete project
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <Link
          to="/$workspace/projects"
          params={{ workspace: workspace.urlKey }}
          className="rounded px-1 py-0.5 font-medium hover:bg-accent"
        >
          Projects
        </Link>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        <ProjectIcon project={project} className="size-3.5" />
        <h1 className="truncate font-medium">{project.name}</h1>
        <FavoriteButton target={{ kind: "project", projectId: project.id }} />
      </PageHeader>

      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-3 md:px-4">
        <nav aria-label="Project" className="flex items-center gap-0.5">
          {tabs.map((t) => (
            <Link
              key={t.id}
              to={to[t.id]}
              params={{ workspace: workspace.urlKey, projectId: project.id }}
              aria-current={tab === t.id ? "page" : undefined}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
                tab === t.id
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span className="text-[12px] text-muted-foreground tabular-nums">{t.count}</span>
              )}
            </Link>
          ))}
        </nav>
        {tab !== "issues" && (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("ml-auto size-7 text-muted-foreground", detailsOpen && "bg-accent")}
            aria-label={detailsOpen ? "Hide details" : "Show details"}
            aria-pressed={detailsOpen}
            title="Toggle details (⌘I)"
            onClick={toggleProjectDetails}
          >
            <PanelRight className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      {tab === "issues" ? (
        <ProjectIssues
          project={project}
          milestone={milestone}
          byMilestone={progress.byMilestone}
          canEdit={canEdit}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          <div className="min-w-0 flex-1 lg:overflow-y-auto">
            {tab === "overview" ? (
              <ProjectOverview
                project={project}
                canEdit={canEdit}
                canModerate={canModerate}
                viewerId={me.user.id}
                progress={progress}
              />
            ) : (
              <div className="mx-auto max-w-3xl px-5 py-8 md:px-10">
                <h2 className="mb-5 text-[13px] font-semibold">Activity</h2>
                <ProjectActivity
                  project={project}
                  renderUpdate={(u) => (
                    <UpdateCard
                      project={project}
                      update={u}
                      viewerId={me.user.id}
                      canDelete={canModerate}
                    />
                  )}
                />
              </div>
            )}
          </div>
          {showDetails && (
            <ProjectSidebar
              project={project}
              canEdit={canEdit}
              progress={progress}
              showActivity={tab !== "activity"}
            />
          )}
        </div>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Delete project “{project.name}”?</DialogTitle>
          <DialogDescription>
            The project, its milestones and updates are removed for everyone. Its issues stay where
            they are.
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setConfirmDelete(false);
                // Leave first: the project disappears from the local store as soon as it's deleted.
                await navigate({
                  to: "/$workspace/projects",
                  params: { workspace: workspace.urlKey },
                });
                deleteProject(workspace.id, project.id).then(
                  () => toast(`Deleted ${project.name}`),
                  () => {},
                );
              }}
            >
              Delete project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
