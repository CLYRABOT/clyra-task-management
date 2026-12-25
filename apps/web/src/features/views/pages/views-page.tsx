/**
 * Saved views (V4): the workspace's views of one kind in three sections, workspace, each team,
 * and the viewer's own; or, under a team, only that team's views.
 */
import type { SyncedView } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { useNavigate } from "@tanstack/react-router";
import { Layers, Plus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  createView,
  useLabels,
  useTeamByKey,
  useTeams,
  useUsers,
  useViews,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ViewEditorDialog } from "../components/view-editor-dialog.tsx";
import { ViewIcon } from "../components/view-icon.tsx";
import { ViewRow } from "../components/view-row.tsx";
import { ViewTabs } from "../components/view-tabs.tsx";
import { sectionCount, VIEW_TABS, type ViewTab, viewSections } from "../model/sections.ts";
import { templateInput, viewTemplates } from "../model/templates.ts";

export function ViewsPage({ tab, teamKey }: { tab: ViewTab; teamKey?: string }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const team = useTeamByKey(workspace.id, teamKey ?? "");
  const teams = useTeams(workspace.id);
  const users = useUsers(workspace.id);
  const views = useViews(workspace.id);
  const [creating, setCreating] = useState(false);
  const kind = VIEW_TABS.find((t) => t.id === tab)?.kind ?? null;
  const navigate = useNavigate();
  const labels = useLabels(workspace.id);
  const templates = useMemo(
    () =>
      kind && !team
        ? viewTemplates(
            kind,
            labels.filter((l) => l.name.trim().toLowerCase() === "bug").map((l) => l.id),
          )
        : [],
    [kind, team, labels],
  );
  const startFromTemplate = async (t: (typeof templates)[number]) => {
    const view = await createView(workspace.id, templateInput(t));
    await navigate({
      to: "/$workspace/view/$viewId",
      params: { workspace: workspace.urlKey, viewId: view.id },
    });
  };
  const showInitiatives = workspace.role !== "guest" && workspace.features.initiatives;
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const sections = useMemo(
    () =>
      kind
        ? viewSections(views, teams, kind, { viewerId: me.user.id, teamId: team?.id ?? null })
        : null,
    [views, teams, kind, me.user.id, team?.id],
  );

  const rows = (list: SyncedView[]) => (
    <ul>
      {list.map((v) => (
        <ViewRow
          key={v.id}
          view={v}
          owner={v.ownerId ? userById.get(v.ownerId) : undefined}
          teams={teams}
          workspaceKey={workspace.urlKey}
        />
      ))}
    </ul>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          kind && (
            <Button
              size="xs"
              variant="outline"
              className="h-7 gap-1.5"
              onClick={() => setCreating(true)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New view
            </Button>
          )
        }
      >
        <h1 className="font-medium">{team ? `${team.name} views` : "Views"}</h1>
      </PageHeader>
      <div className="flex h-11 shrink-0 items-center border-b px-3 md:px-6">
        <ViewTabs
          tab={tab}
          workspaceKey={workspace.urlKey}
          teamKey={team?.key}
          showInitiatives={showInitiatives}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!kind ? (
          <Empty title="Dashboards are on the way">
            Dashboards put charts from several views on one page.
          </Empty>
        ) : !sections || sectionCount(sections) === 0 ? (
          <Empty
            title="No views yet"
            action={
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus className="size-3.5" aria-hidden="true" />
                New view
              </Button>
            }
          >
            Save a filtered list to come back to it, and share it with a team or the workspace.
            {templates.length > 0 && (
              <span className="mt-6 flex w-full flex-col gap-1.5 text-left">
                <span className="text-[12px] font-medium text-muted-foreground">
                  Or start from a template
                </span>
                {templates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void startFromTemplate(t)}
                    className="flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left hover:bg-accent/50"
                  >
                    <ViewIcon view={{ kind: t.kind, icon: null, color: null }} className="mt-0.5" />
                    <span className="flex flex-col">
                      <span className="text-sm font-medium text-foreground">{t.name}</span>
                      <span className="text-[12px] text-muted-foreground">{t.description}</span>
                    </span>
                  </button>
                ))}
              </span>
            )}
          </Empty>
        ) : (
          <>
            {sections.workspace.length > 0 && (
              <Section title="Workspace views">{rows(sections.workspace)}</Section>
            )}
            {sections.teams.map(({ team: t, views: list }) => (
              <Section key={t.id} title={team ? "Team views" : t.name}>
                {rows(list)}
              </Section>
            ))}
            {sections.personal.length > 0 && (
              <Section title="Personal">{rows(sections.personal)}</Section>
            )}
          </>
        )}
      </div>
      {kind && creating && (
        <ViewEditorDialog
          open={creating}
          onOpenChange={setCreating}
          target={{ mode: "create", kind, teamId: team?.id ?? null }}
        />
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="sticky top-0 z-10 flex h-9 items-center border-b bg-subtle px-3 text-[13px] font-medium text-muted-foreground md:px-6">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 px-6 py-24 text-center">
      <Layers className="size-8 text-muted-foreground" aria-hidden="true" />
      <h2 className="font-medium">{title}</h2>
      <div className="flex w-full flex-col items-center text-sm text-muted-foreground">
        {children}
      </div>
      {action}
    </div>
  );
}
