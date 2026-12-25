/** "Exploring": public teams you opened but aren't on (T13), each with a Join button. */
import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { X } from "lucide-react";
import { canSelfJoin, joinTeam, TeamIcon, useMyTeams, useTeams } from "#/features/issues/index.ts";
import { NavLink, Section } from "#/shared/components/sidebar-nav.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { stopExploring, useExploringTeamIds } from "#/shared/lib/exploring-store.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function ExploringNav() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const ids = useExploringTeamIds();
  const all = useTeams(workspace.id);
  const mine = new Set(useMyTeams(workspace.id, me.user.id).map((t) => t.id));
  const teams = ids
    .map((id) => all.find((t) => t.id === id))
    .filter((t): t is SyncedTeam => t !== undefined && !mine.has(t.id));
  if (teams.length === 0) return null;
  return (
    <Section title="Exploring">
      {teams.map((team) => (
        <div key={team.id} className="group/explore relative">
          <NavLink
            to="/$workspace/team/$teamKey/$view"
            params={{ workspace: workspace.urlKey, teamKey: team.key, view: "all" }}
            icon={<TeamIcon team={team} />}
            label={team.name}
          />
          <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5">
            {canSelfJoin(team, workspace.role) && (
              <Button
                size="xs"
                variant="outline"
                className="h-5 px-1.5 text-[11px]"
                aria-label={`Join ${team.name}`}
                onClick={() =>
                  joinTeam(workspace.id, team.id)
                    .then(() => toast.success(`You joined ${team.name}`))
                    .catch((e) =>
                      toast.error(e instanceof ApiError ? e.message : "Couldn't join the team"),
                    )
                }
              >
                Join
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Stop exploring ${team.name}`}
              className="size-5 text-muted-foreground opacity-0 group-hover/explore:opacity-100 focus-visible:opacity-100"
              onClick={() => stopExploring(team.id)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        </div>
      ))}
    </Section>
  );
}
