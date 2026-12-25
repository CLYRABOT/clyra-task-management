import { DEFAULT_TEAM_VIEWS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FilterX, Layers } from "lucide-react";
import { useEffect, useMemo } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { SaveViewButton } from "#/shared/lib/save-view-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamIcon } from "../components/bits.tsx";
import { DisplayMenu } from "../components/display-menu.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { DetailsPanel, InsightsPanel } from "../components/issue-panels.tsx";
import { IssueBoard, IssueList } from "../components/issue-views.tsx";
import { RetiredTeamBanner } from "../components/retired-team-banner.tsx";
import { JoinTeamButton, useExploreTeam } from "../components/team-membership.tsx";
import { TeamNotificationsMenu } from "../components/team-notifications-menu.tsx";
import {
  ActiveFilters,
  DetailsButton,
  FilterMenu,
  InsightsButton,
  NewIssueButton,
  pillTabClass,
  Toolbar,
} from "../components/toolbar.tsx";
import { useIssues, useLabels, useTeamByKey, useUsers, useWorkflowStates } from "../data/hooks.ts";
import { useProjects } from "../data/project-hooks.ts";
import { applyDisplayFilters, sortIssues } from "../lib/display.ts";
import { useIssueLookups } from "../lib/lookups.ts";
import {
  applyFilters,
  EMPTY_FILTERS,
  filterCount,
  type IssueLayout,
  type IssueView,
  orderedStates,
  teamPageViewFilter,
  VIEW_LABELS,
  VIEW_STATE_TYPES,
  VIEWS,
} from "../lib/view.ts";
import { clearFilters, openCreateIssue, useDisplay, useIssuesUi } from "../ui-store.ts";

export function TeamIssuesPage({
  teamKey,
  view,
  layout,
}: {
  teamKey: string;
  view: IssueView;
  layout: IssueLayout;
}) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const team = useTeamByKey(workspace.id, teamKey);
  const teamStates = useWorkflowStates(team?.id);
  const users = useUsers(workspace.id);
  const labels = useLabels(workspace.id);
  const projects = useProjects(workspace.id);
  const lookups = useIssueLookups(workspace.id);
  const filters = useIssuesUi((s) => s.filters);
  const panel = useIssuesUi((s) => s.panel);
  const display = useDisplay();
  const stateTypes = VIEW_STATE_TYPES[view];
  const all = useIssues({ workspaceId: workspace.id, teamId: team?.id ?? "-", stateTypes });

  // The view's issues before toolbar filters: what the Details panel counts.
  const scoped = useMemo(
    () =>
      applyDisplayFilters(
        applyFilters(all, EMPTY_FILTERS, lookups, DEFAULT_TEAM_VIEWS[view].filter),
        display,
      ),
    [all, lookups, view, display],
  );
  const issues = useMemo(
    () => sortIssues(applyFilters(scoped, filters, lookups), display, lookups.states),
    [scoped, filters, lookups, display],
  );
  const columns = orderedStates(teamStates, stateTypes);

  // Filters reference team-specific states, so they don't carry over to another team.
  const teamId = team?.id;
  useEffect(() => {
    if (teamId) clearFilters();
  }, [teamId]);
  useExploreTeam(team);

  if (!team) {
    return (
      <EmptyState
        icon={Layers}
        title="Team not found"
        description={`There's no team with the key ${teamKey.toUpperCase()} in this workspace.`}
      />
    );
  }

  const viewProps = {
    issues,
    teamStates: columns,
    lookups,
    workspaceKey: workspace.urlKey,
    workspaceId: workspace.id,
    teamId: team.id,
  };
  const setLayout = (l: IssueLayout) =>
    void navigate({
      to: "/$workspace/team/$teamKey/$view",
      params: { workspace: workspace.urlKey, teamKey: team.key, view },
      search: { layout: l },
    });

  return (
    <>
      <PageHeader
        actions={
          <>
            <span className="mr-1 text-[12px] text-muted-foreground tabular-nums">
              {issues.length} {issues.length === 1 ? "issue" : "issues"}
            </span>
            <JoinTeamButton team={team} />
            <TeamNotificationsMenu teamId={team.id} teamName={team.name} />
            <NewIssueButton teamId={team.id} />
          </>
        }
      >
        <Link
          to="/$workspace/team/$teamKey"
          params={{ workspace: workspace.urlKey, teamKey: team.key }}
          className="flex min-w-0 items-center gap-2 rounded-sm outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <TeamIcon team={team} />
          <span className="truncate font-medium">{team.name}</span>
        </Link>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        <h1 className="truncate text-muted-foreground">Issues</h1>
        <FavoriteButton target={{ kind: "team_issues", teamId: team.id, view }} />
      </PageHeader>
      <RetiredTeamBanner team={team} />
      <Toolbar
        actions={
          <>
            <FilterMenu states={teamStates} users={users} labels={labels} projects={projects} />
            <DisplayMenu layout={layout} onLayoutChange={setLayout} />
            <SaveViewButton
              kind="issue"
              filter={teamPageViewFilter(team.id, view, filters)}
              display={{ ...display, layout }}
              teamId={team.id}
              enabled={filterCount(filters) > 0}
            />
            <InsightsButton />
            <DetailsButton />
          </>
        }
      >
        <nav aria-label="Views" className="flex items-center gap-0.5">
          {VIEWS.map((v) => (
            <Link
              key={v}
              to="/$workspace/team/$teamKey/$view"
              params={{ workspace: workspace.urlKey, teamKey: team.key, view: v }}
              search={{ layout }}
              aria-current={v === view ? "page" : undefined}
              className={pillTabClass(v === view)}
            >
              {VIEW_LABELS[v]}
            </Link>
          ))}
        </nav>
      </Toolbar>
      <ActiveFilters states={teamStates} users={users} labels={labels} projects={projects} />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {all.length === 0 ? (
            <EmptyState
              icon={Layers}
              title={
                view === "all" ? "No issues yet" : `No ${VIEW_LABELS[view].toLowerCase()} issues`
              }
              description="Issues track the work your team does. Create one to get started."
              action={
                <Button size="sm" onClick={() => openCreateIssue({ teamId: team.id })}>
                  New issue
                </Button>
              }
            />
          ) : issues.length === 0 && filterCount(filters) > 0 ? (
            <EmptyState
              icon={FilterX}
              title="No matching issues"
              description="No issues match the current filters."
              action={
                <Button size="sm" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : layout === "board" ? (
            <IssueBoard {...viewProps} />
          ) : (
            <IssueList {...viewProps} />
          )}
        </div>
        {panel === "insights" && (
          <InsightsPanel issues={issues} lookups={lookups} teamStates={columns} />
        )}
        {panel === "details" && <DetailsPanel issues={scoped} lookups={lookups} />}
      </div>
    </>
  );
}
