/**
 * One saved view. Its name opens the view menu (V5); V6 adds the list itself with the saved
 * filter and display options.
 */
import { Layers } from "lucide-react";
import { useTeamMembers, useTeams, useUsers, useView } from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ViewMenu } from "../components/view-menu.tsx";
import { canEditView } from "../model/permissions.ts";
import { scopeLabel } from "../model/sections.ts";

export function ViewPage({ viewId }: { viewId: string }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const view = useView(workspace.id, viewId);
  const teams = useTeams(workspace.id);
  const teamMembers = useTeamMembers(view?.teamId ?? undefined);
  const owner = useUsers(workspace.id).find((u) => u.id === view?.ownerId);

  if (!view)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <h1 className="font-medium">View not found</h1>
        </PageHeader>
        <p className="p-6 text-sm text-muted-foreground">
          It was deleted, or it isn't shared with you.
        </p>
      </div>
    );

  const canEdit = canEditView(view, { id: me.user.id, role: workspace.role, teamMembers });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        <ViewMenu view={view} canEdit={canEdit} />
        <FavoriteButton target={{ kind: "view", viewId: view.id }} />
      </PageHeader>
      <div className="mx-auto flex max-w-sm flex-col items-center gap-2 px-6 py-24 text-center">
        <Layers className="size-8 text-muted-foreground" aria-hidden="true" />
        {view.description && <p className="text-sm">{view.description}</p>}
        <p className="text-sm text-muted-foreground">
          {scopeLabel(view, teams)} view{owner ? ` · owned by ${owner.name}` : ""}
        </p>
      </div>
    </div>
  );
}
