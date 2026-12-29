import { Button } from "@clyra/ui/components/button";
import { Kbd } from "@clyra/ui/components/kbd";
import { Box, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  TeamIcon,
  useInitiatives,
  useProjectLabels,
  useTeamByKey,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { openCreateProject } from "../ui-store.ts";
import { BoardView } from "../views/components/board-view.tsx";
import { CalendarView } from "../views/components/calendar-view.tsx";
import type { CellContext } from "../views/components/columns.tsx";
import { FilterChips, FilterMenu, type FilterSources } from "../views/components/filter-menu.tsx";
import { GalleryView } from "../views/components/gallery-view.tsx";
import { ManageView } from "../views/components/manage-view.tsx";
import { PortfolioView } from "../views/components/portfolio-view.tsx";
import { QuickFilters, SummaryStrip } from "../views/components/summary-strip.tsx";
import { TableView } from "../views/components/table-view.tsx";
import { TimelineView } from "../views/components/timeline-view.tsx";
import { ViewTabs } from "../views/components/view-tabs.tsx";
import { WorkloadView } from "../views/components/workload-view.tsx";
import { filterRows, groupRows, type RowGroup, sortRows } from "../views/model/query.ts";
import { type ProjectRow, useProjectRows } from "../views/model/rows.ts";
import type { ProjectsView, QuickFilter } from "../views/model/views.ts";
import { updateView, useProjectViews } from "../views/store/views-store.ts";

const GROUPED_LAYOUTS = new Set<ProjectsView["layout"]>([
  "table",
  "portfolio",
  "gallery",
  "timeline",
]);

/** The workspace's projects, or one team's when `teamKey` is given, through saved views. */
export function ProjectsPage({ teamKey }: { teamKey?: string }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const team = useTeamByKey(workspace.id, teamKey ?? "");
  const all = useProjectRows(workspace.id, team?.id);
  const { views, activeId } = useProjectViews(workspace.id);
  const view = views.find((v) => v.id === activeId) ?? (views[0] as ProjectsView);
  const users = useUsers(workspace.id);
  const teams = useTeams(workspace.id);
  const labels = useProjectLabels(workspace.id);
  const initiatives = useInitiatives(workspace.id);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [managing, setManaging] = useState(false);
  const canEdit = workspace.role !== "guest";
  const create = canEdit ? () => openCreateProject(team?.id ?? null) : undefined;

  const change = (patch: Partial<ProjectsView>) => updateView(workspace.id, view.id, patch);
  const toggleQuick = (q: QuickFilter) =>
    change({
      quick: view.quick.includes(q) ? view.quick.filter((x) => x !== q) : [...view.quick, q],
    });

  const rows = useMemo(
    () => sortRows(filterRows(all, view, { viewerId: me.user.id, search }), view.sort),
    [all, view, me.user.id, search],
  );
  // Board columns are statuses; calendar and workload have their own axes.
  const groups = useMemo(
    () => groupRows(rows, GROUPED_LAYOUTS.has(view.layout) ? view.groupBy : "none"),
    [rows, view.layout, view.groupBy],
  );
  const ctx: CellContext = useMemo(
    () => ({ canEdit, workspaceKey: workspace.urlKey, users, teams, labels }),
    [canEdit, workspace.urlKey, users, teams, labels],
  );
  const sources: FilterSources = useMemo(
    () => ({ users, teams, labels, initiatives }),
    [users, teams, labels, initiatives],
  );
  const narrowed = isNarrowed(view, search);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          all.length > 0 &&
          create && (
            <Button size="xs" variant="outline" className="h-7 gap-1.5" onClick={create}>
              <Plus className="size-3.5" aria-hidden="true" />
              New project
            </Button>
          )
        }
      >
        <PageTitle team={team} />
      </PageHeader>

      {all.length === 0 ? (
        <EmptyState onCreate={create} />
      ) : (
        <>
          <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 md:px-4">
            <ViewTabs workspaceId={workspace.id} views={views} activeId={view.id} />
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <SearchBox
                search={search}
                onSearch={setSearch}
                searching={searching}
                onSearching={setSearching}
              />
              <FilterMenu
                view={view}
                sources={sources}
                onChange={(filters) => change({ filters })}
              />
              <Button
                variant="ghost"
                size="xs"
                className="h-7 gap-1.5 px-2 text-muted-foreground"
                onClick={() => setManaging(true)}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Manage view</span>
              </Button>
            </div>
          </div>

          <div className="flex shrink-0 flex-col">
            <SummaryStrip rows={all} quick={view.quick} onToggle={toggleQuick} />
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
              <QuickFilters
                quick={view.quick}
                hideClosed={view.hideClosed}
                onToggle={toggleQuick}
                onHideClosed={(hideClosed) => change({ hideClosed })}
              />
              <FilterChips
                view={view}
                sources={sources}
                onChange={(filters) => change({ filters })}
              />
              <span className="ml-auto text-[13px] text-muted-foreground tabular-nums">
                {narrowed ? `${rows.length} of ${all.length}` : all.length}{" "}
                {all.length === 1 ? "project" : "projects"}
              </span>
            </div>
          </div>

          {rows.length === 0 ? (
            <NoMatches
              onClear={() => {
                setSearch("");
                change({ filters: [], quick: [], hideClosed: false });
              }}
            />
          ) : (
            <ViewLayout
              view={view}
              rows={rows}
              groups={groups}
              ctx={ctx}
              sources={sources}
              canEdit={canEdit}
              workspaceId={workspace.id}
              workspaceKey={workspace.urlKey}
              users={users}
              teams={teams}
              onChange={change}
              onCreate={create}
            />
          )}

          <ManageView
            open={managing}
            onOpenChange={setManaging}
            workspaceId={workspace.id}
            view={view}
            rows={rows}
            canDelete={views.length > 1}
            onChange={change}
          />
        </>
      )}
    </div>
  );
}

const isNarrowed = (view: ProjectsView, search: string) =>
  view.filters.length > 0 || view.quick.length > 0 || view.hideClosed || search.trim() !== "";

function PageTitle({ team }: { team: ReturnType<typeof useTeamByKey> }) {
  if (!team)
    return (
      <>
        <h1 className="font-medium">Projects</h1>
        <FavoriteButton target={{ kind: "page", view: "projects" }} />
      </>
    );
  return (
    <>
      <TeamIcon team={team} />
      <span className="font-medium">{team.name}</span>
      <span className="text-muted-foreground">›</span>
      <h1 className="font-medium">Projects</h1>
    </>
  );
}

/** The search button, which becomes a field while it has focus or text. */
function SearchBox({
  search,
  onSearch,
  searching,
  onSearching,
}: {
  search: string;
  onSearch: (search: string) => void;
  searching: boolean;
  onSearching: (searching: boolean) => void;
}) {
  if (!searching && !search)
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 text-muted-foreground"
        aria-label="Search projects"
        onClick={() => onSearching(true)}
      >
        <Search className="size-3.5" aria-hidden="true" />
      </Button>
    );
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-md border px-2 focus-within:ring-2 focus-within:ring-ring/40">
      <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <input
        // biome-ignore lint/a11y/noAutofocus: opened by the search button on purpose
        autoFocus
        aria-label="Search projects"
        placeholder="Search projects…"
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        onBlur={() => onSearching(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onSearch("");
            e.currentTarget.blur();
          }
        }}
        className="w-32 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground md:w-44"
      />
      {search && (
        <button
          type="button"
          aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSearch("")}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

function NoMatches({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-[13px] text-muted-foreground">No projects match this view.</p>
      <Button size="xs" variant="outline" className="h-7" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}

/** The active view's layout over the matching rows. */
function ViewLayout({
  view,
  rows,
  groups,
  ctx,
  sources,
  canEdit,
  workspaceId,
  workspaceKey,
  users,
  teams,
  onChange,
  onCreate,
}: {
  view: ProjectsView;
  rows: ProjectRow[];
  groups: RowGroup[];
  ctx: CellContext;
  sources: FilterSources;
  canEdit: boolean;
  workspaceId: string;
  workspaceKey: string;
  users: ReturnType<typeof useUsers>;
  teams: ReturnType<typeof useTeams>;
  onChange: (patch: Partial<ProjectsView>) => void;
  onCreate: (() => void) | undefined;
}) {
  const grouped = view.groupBy !== "none";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {view.layout === "table" && (
        <TableView
          view={view}
          groups={groups}
          rows={rows}
          ctx={ctx}
          sources={sources}
          onChange={onChange}
          onCreate={onCreate}
        />
      )}
      {view.layout === "portfolio" && (
        <PortfolioView groups={groups} grouped={grouped} workspaceKey={workspaceKey} />
      )}
      {view.layout === "board" && (
        <BoardView
          rows={rows}
          hideClosed={view.hideClosed}
          canEdit={canEdit}
          workspaceKey={workspaceKey}
          onCreate={onCreate}
        />
      )}
      {view.layout === "gallery" && (
        <GalleryView groups={groups} grouped={grouped} workspaceKey={workspaceKey} />
      )}
      {view.layout === "timeline" && (
        <TimelineView
          groups={groups}
          grouped={grouped}
          scale={view.timelineScale}
          canEdit={canEdit}
          workspaceKey={workspaceKey}
          onScale={(timelineScale) => onChange({ timelineScale })}
        />
      )}
      {view.layout === "calendar" && (
        <CalendarView rows={rows} canEdit={canEdit} workspaceKey={workspaceKey} />
      )}
      {view.layout === "workload" && (
        <WorkloadView
          workspaceId={workspaceId}
          workspaceKey={workspaceKey}
          rows={rows}
          users={users}
          teams={teams}
          view={view}
          onChange={onChange}
        />
      )}
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle shadow-xs">
        <Box className="size-5 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="max-w-sm">
        <h2 className="text-sm font-semibold">Projects</h2>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Projects are larger units of work with a clear outcome, such as a new feature you want to
          ship. They can be shared across multiple teams and are made up of issues and optional
          milestones.
        </p>
      </div>
      {onCreate && (
        <div className="flex items-center gap-3">
          <Button size="sm" className="h-8" onClick={onCreate}>
            Create new project
          </Button>
          <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
            <Kbd>N</Kbd>
            then
            <Kbd>P</Kbd>
          </span>
        </div>
      )}
    </div>
  );
}
