/** Administration → Teams → "Add me to the team". Joining a private team as an admin is audited (D17). */
import type { AdminTeamRow } from "@clyra/domain";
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
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { joinTeam } from "#/features/issues/index.ts";
import { ApiError } from "#/shared/lib/api.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { adminTeamsQuery } from "../data/admin-teams.ts";

export function AddMeDialog({ team, onClose }: { team: AdminTeamRow; onClose: () => void }) {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const add = () => {
    setBusy(true);
    joinTeam(workspace.id, team.id)
      .then(() => {
        toast.success(`You joined ${team.name}`);
        return queryClient.invalidateQueries({ queryKey: adminTeamsQuery(workspace.id).queryKey });
      })
      .catch((e) => toast.error(e instanceof ApiError ? e.message : "Couldn't join the team"))
      .finally(() => {
        setBusy(false);
        onClose();
      });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add yourself to {team.name}?</DialogTitle>
          <DialogDescription>
            {team.private
              ? `${team.name} is private. Joining gives you access to all of its issues, and the team's members can see you joined. This is recorded in the audit log.`
              : `${team.name} will show up in your sidebar.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={add}>
            Add me
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
