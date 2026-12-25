/** Join and leave a team: the button on a team's pages and the "Leave team" confirmation. */
import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { toast } from "@clyra/ui/components/sonner";
import { UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "#/shared/lib/api.ts";
import { exploreTeam, stopExploring } from "#/shared/lib/exploring-store.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useTeamMembers } from "../data/hooks.ts";
import { canSelfJoin, joinTeam, leaveTeam } from "../data/team-membership.ts";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

/** Opening a team you aren't on lists it under "Exploring" in the sidebar until you join or reload. */
export function useExploreTeam(team: SyncedTeam | undefined) {
  const me = useMe();
  const members = useTeamMembers(team?.id);
  const member = members.some((m) => m.principalId === me.user.id);
  const teamId = team?.id;
  useEffect(() => {
    if (!teamId) return;
    if (member) stopExploring(teamId);
    else exploreTeam(teamId);
  }, [teamId, member]);
}

/** "Join team", shown to people who can see a team but aren't on it and may join it. */
export function JoinTeamButton({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const members = useTeamMembers(team.id);
  const [busy, setBusy] = useState(false);
  if (members.some((m) => m.principalId === me.user.id)) return null;
  if (!canSelfJoin(team, workspace.role)) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 gap-1.5 text-[12px]"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        joinTeam(workspace.id, team.id)
          .then(() => toast.success(`You joined ${team.name}`))
          .catch((e) => toast.error(errorText(e)))
          .finally(() => setBusy(false));
      }}
    >
      <UserPlus className="size-3.5" aria-hidden="true" />
      Join team
    </Button>
  );
}

export function LeaveTeamDialog({
  team,
  open,
  onOpenChange,
}: {
  team: SyncedTeam;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const leave = () => {
    setBusy(true);
    leaveTeam(workspace.id, team.id, me.user.id)
      .then(() => toast.success(`You left ${team.name}`))
      .catch((e) => toast.error(errorText(e)))
      .finally(() => {
        setBusy(false);
        onOpenChange(false);
      });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Leave {team.name}?</DialogTitle>
          <DialogDescription>
            {team.private
              ? "This team is private: you'll lose access to its issues until someone adds you back."
              : "The team leaves your sidebar. You can still find its issues, and join again later."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={leave}>
            Leave team
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
