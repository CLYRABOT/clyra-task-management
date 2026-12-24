/**
 * The initiatives list screen. Thin by design: the data hook works out what to show, and the
 * toolbar, filter bar, list and empty states draw it.
 */
import { Button } from "@clyra/ui/components/button";
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { InlineInitiativeComposer } from "../components/create/inline-initiative-composer.tsx";
import { FilteredEmpty } from "../components/empty/filtered-empty.tsx";
import { NoInitiatives } from "../components/empty/no-initiatives.tsx";
import { InitiativesList } from "../components/list/initiatives-list.tsx";
import { AdvancedFilterDialog } from "../components/toolbar/advanced-filter/advanced-filter-dialog.tsx";
import { FilterBar } from "../components/toolbar/filter-bar.tsx";
import { ListToolbar } from "../components/toolbar/list-toolbar.tsx";
import { useInitiativeList } from "../data/use-initiative-list.ts";
import { composerDefaults } from "../model/composer-defaults.ts";
import { EMPTY_FILTER, toggleSetValue } from "../model/filters.ts";
import { INITIATIVE_TABS, type InitiativeTab } from "../model/view-config.ts";
import { draftIsFor, startInitiativeDraft, useInitiativeDraft } from "../store/composer-store.ts";
import { clearFilter, setInitiativesView } from "../store/view-store.ts";

export function InitiativesPage({
  tab,
  legacyCompleted = false,
}: {
  tab: InitiativeTab;
  /** Opened from an old "Completed" tab link: show All, filtered to completed and canceled. */
  legacyCompleted?: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const data = useInitiativeList(workspace.id, tab);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const drafting = useInitiativeDraft((s) => draftIsFor(s, null));
  const session = useInitiativeDraft((s) => s.session);
  const create = () => startInitiativeDraft();
  const defaults = useMemo(
    () => composerDefaults(tab, data.view.filter, data.lookups.viewerId),
    [tab, data.view.filter, data.lookups.viewerId],
  );
  const composer = drafting && (
    <InlineInitiativeComposer
      key={session}
      workspaceId={workspace.id}
      defaults={defaults}
      className="mx-2 my-2 md:mr-4 md:ml-8"
    />
  );

  useEffect(() => {
    if (!legacyCompleted) return;
    const completed = toggleSetValue(
      toggleSetValue(EMPTY_FILTER, "status", "completed"),
      "status",
      "canceled",
    );
    setInitiativesView(workspace.id, { filter: completed });
    void navigate({
      to: "/$workspace/initiatives",
      params: { workspace: workspace.urlKey },
      search: { tab: "all" },
      replace: true,
    });
  }, [legacyCompleted, navigate, workspace.id, workspace.urlKey]);

  const tabLabel = INITIATIVE_TABS.find((t) => t.id === tab)?.label ?? "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          data.initiatives.length > 0 && (
            <Button variant="ghost" size="xs" className="h-7 gap-1.5" onClick={create}>
              <Plus className="size-3.5" aria-hidden="true" />
              New initiative
            </Button>
          )
        }
      >
        <h1 className="font-medium">Initiatives</h1>
        <FavoriteButton target={{ kind: "page", view: "initiatives" }} />
      </PageHeader>

      {data.initiatives.length === 0 ? (
        drafting ? (
          <div className="mx-auto w-full max-w-3xl pt-6">{composer}</div>
        ) : (
          <NoInitiatives onCreate={create} />
        )
      ) : (
        <>
          <ListToolbar
            workspaceId={workspace.id}
            workspaceKey={workspace.urlKey}
            tab={tab}
            view={data.view}
            tabFacts={data.tabFacts}
            lookups={data.lookups}
            onAdvanced={() => setAdvancedOpen(true)}
          />
          <FilterBar
            workspaceId={workspace.id}
            filter={data.view.filter}
            tabFacts={data.tabFacts}
            lookups={data.lookups}
            onAdvanced={() => setAdvancedOpen(true)}
          />
          {data.list.shown === 0 ? (
            <>
              {composer}
              <FilteredEmpty
                hidden={data.list.hidden}
                tabLabel={tabLabel}
                onClear={() => clearFilter(workspace.id)}
              />
            </>
          ) : (
            <InitiativesList
              list={data.list}
              grouping={data.view.grouping}
              properties={data.view.properties}
              lookups={data.lookups}
              collapsed={data.collapsed}
              onToggle={data.toggleCollapsed}
              workspaceKey={workspace.urlKey}
            >
              {composer}
            </InitiativesList>
          )}
          <AdvancedFilterDialog
            open={advancedOpen}
            onOpenChange={setAdvancedOpen}
            workspaceId={workspace.id}
            filter={data.view.filter}
            lookups={data.lookups}
          />
        </>
      )}
    </div>
  );
}
