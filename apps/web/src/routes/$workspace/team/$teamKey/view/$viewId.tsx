import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TeamViewTabs, useTeamByKey } from "#/features/issues/index.ts";
import { ViewPage } from "#/features/views/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const search = z.object({
  f: z.string().max(8000).optional().catch(undefined),
  edit: z.boolean().optional().catch(undefined),
});

/** A team's own tab (a contextual view, V7): the view, under the team's tab row. */
export const Route = createFileRoute("/$workspace/team/$teamKey/view/$viewId")({
  validateSearch: search,
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} view · Clyra` }] }),
  component: function TeamViewRoute() {
    const { viewId, teamKey } = Route.useParams();
    const { f, edit } = Route.useSearch();
    const navigate = Route.useNavigate();
    const workspace = useCurrentWorkspace();
    const team = useTeamByKey(workspace.id, teamKey);
    return (
      <ViewPage
        viewId={viewId}
        f={f}
        onFilterChange={(next) => void navigate({ search: { f: next }, replace: true })}
        edit={edit}
        onEditDone={() =>
          void navigate({ search: (s) => ({ ...s, edit: undefined }), replace: true })
        }
        tabs={
          team
            ? (view) => (
                <TeamViewTabs
                  team={team}
                  workspaceId={workspace.id}
                  workspaceKey={workspace.urlKey}
                  current={view.id}
                  canAdd={workspace.role !== "guest" && !team.retiredAt}
                />
              )
            : undefined
        }
      />
    );
  },
});
