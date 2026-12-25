/** One saved view in the Views page list: icon, name and description, owner, scope, star. */
import type { SyncedTeam, SyncedUser, SyncedView } from "@clyra/domain";
import { Link } from "@tanstack/react-router";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { scopeLabel } from "../model/sections.ts";
import { ViewIcon } from "./view-icon.tsx";
import { ViewStar } from "./view-star.tsx";

export function ViewRow({
  view,
  owner,
  teams,
  workspaceKey,
}: {
  view: SyncedView;
  owner: SyncedUser | undefined;
  teams: readonly SyncedTeam[];
  workspaceKey: string;
}) {
  return (
    <li className="group relative flex h-11 items-center gap-3 border-b px-3 hover:bg-accent/40 md:px-6">
      <ViewIcon view={view} />
      <Link
        to="/$workspace/view/$viewId"
        params={{ workspace: workspaceKey, viewId: view.id }}
        className="min-w-0 flex-1 truncate text-sm outline-none after:absolute after:inset-0 focus-visible:underline"
      >
        <span className="font-medium">{view.name}</span>
        {view.description && <span className="ml-2 text-muted-foreground">{view.description}</span>}
      </Link>
      <span className="hidden w-40 shrink-0 items-center gap-2 truncate text-[13px] text-muted-foreground sm:flex">
        {owner ? (
          <>
            <UserAvatar id={owner.id} name={owner.name} image={owner.image} className="size-4" />
            <span className="truncate">{owner.name}</span>
          </>
        ) : (
          <span>No owner</span>
        )}
      </span>
      <span className="hidden w-28 shrink-0 truncate text-[13px] text-muted-foreground md:block">
        {scopeLabel(view, teams)}
      </span>
      <span className="relative z-10">
        <ViewStar workspaceId={view.workspaceId} viewId={view.id} />
      </span>
    </li>
  );
}
