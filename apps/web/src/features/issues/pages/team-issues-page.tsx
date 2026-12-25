import { DEFAULT_TEAM_VIEWS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FilterX, Layers } from "lucide-react";
import { useEffect, useMemo } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamIcon } from "../components/bits.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { IssueBoard, IssueList } from "../components/issue-views.tsx";
import { RetiredTeamBanner } from "../components/retired-team-banner.tsx";
import { JoinTeamButton, useExploreTeam } from "../components/team-membership.tsx";
import { TeamNotificationsMenu } from "../components/team-notifications-menu.tsx";
import {
  ActiveFilters,
  DisplayMenu,
  FilterMenu,
  LayoutSwitch,
  NewIssueButton,
  pillTabClass,
  Toolbar,
} from "../components/toolbar.tsx";
import {
  useAllWorkflowStates,
  useIssues,
  useLabels,
  useSubTeamIds,
  useTeamByKey,
  useUsers,
  useWorkflowStates,
} from "../data/hooks.ts";
import { useIssueLookups } from "../lib/lookups.ts";
import {
  applyFilters,
  filterCount,
  type IssueLayout,
  type IssueView,
  orderedStates,
  sortIssues,
  VIEW_LABELS,
  VIEW_STATE_TYPES,
  VIEWS,
} from "../lib/view.ts";
import { clearFilters, openCreateIssue, useIssuesUi } from "../ui-store.ts";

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
  const lookups = useIssueLookups(workspace.id);
  const filters = useIssuesUi((s) => s.filters);
  const ordering = useIssuesUi((s) => s.ordering);
  const stateTypes = VIEW_STATE_TYPES[view];
  const subTeamIds = useSubTeamIds(team?.id);
  const showSubTeams = useIssuesUi((s) => s.showSubTeamIssues);
  const all = useIssues({
    workspaceId: workspace.id,
    teamId: team?.id ?? "-",
    alsoTeamIds: showSubTeams ? subTeamIds : undefined,
    stateTypes,
  });
  // Sub-teams with their own workflow add their states as extra columns.
  const allStates = useAllWorkflowStates(workspace.id);
  const boardStates = useMemo(() => {
    const extra = new Set(all.map((i) => i.stateId));
    const own = new Set(teamStates.map((s) => s.id));
    return [
      ...teamStates,
      ...allStates
        .filter((s) => extra.has(s.id) && !own.has(s.id))
        .sort((a, b) => a.position - b.position),
    ];
  }, [all, teamStates, allStates]);

  const issues = useMemo(
    () =>
      sortIssues(applyFilters(all, filters, lookups, DEFAULT_TEAM_VIEWS[view].filter), ordering),
    [all, filters, lookups, ordering, view],
  );
  const columns = orderedStates(boardStates, stateTypes);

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
    states: columns,
    teamStates,
    lookups,
    workspaceKey: workspace.urlKey,
    workspaceId: workspace.id,
    teamId: team.id,
  };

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
            <FilterMenu states={teamStates} users={users} labels={labels} />
            <DisplayMenu
              showEmptyGroupsOption={layout === "list"}
              showSubTeamsOption={subTeamIds.length > 0}
            />
            <NewIssueButton teamId={team.id} />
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
        <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
        <LayoutSwitch
          value={layout}
          onChange={(l) =>
            void navigate({
              to: "/$workspace/team/$teamKey/$view",
              params: { workspace: workspace.urlKey, teamKey: team.key, view },
              search: { layout: l },
            })
          }
        />
      </Toolbar>
      <ActiveFilters states={teamStates} users={users} labels={labels} />
      {all.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={view === "all" ? "No issues yet" : `No ${VIEW_LABELS[view].toLowerCase()} issues`}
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
    </>
  );
}
