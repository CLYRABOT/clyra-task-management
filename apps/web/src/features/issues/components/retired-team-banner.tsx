/** "This team is retired" (T11), with a way back for the team's owners and workspace admins. */
import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Archive } from "lucide-react";
import { useState } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useTeamPermissions } from "../data/cycles.ts";
import { unretireTeam } from "../data/team-membership.ts";

export function RetiredTeamBanner({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const can = useTeamPermissions(team, workspace.role);
  const [busy, setBusy] = useState(false);
  if (!team.retiredAt) return null;
  const restore = () => {
    setBusy(true);
    unretireTeam(workspace.id, team.id)
      .then(() => toast.success(`${team.name} is active again`))
      .catch((e) => toast.error(e instanceof Error ? e.message : "Something went wrong"))
      .finally(() => setBusy(false));
  };
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b bg-subtle px-4 py-2 text-[13px]"
    >
      <Archive className="size-4 text-muted-foreground" aria-hidden />
      <span className="flex-1">
        This team is retired. Its issues are read-only until it's restored.
      </span>
      {can.manage && (
        <Button size="sm" variant="outline" disabled={busy} onClick={restore}>
          Restore team
        </Button>
      )}
    </div>
  );
}
