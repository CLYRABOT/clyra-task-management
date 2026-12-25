/** Delete a team (T10): typing the team's key confirms it. Restorable for 30 days. */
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
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { deleteTeam } from "../data/admin-teams.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function DeleteTeamDialog({
  team,
  open,
  onOpenChange,
}: {
  team: SyncedTeam;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim().toUpperCase() === team.key;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    deleteTeam(workspace.id, team.id, typed)
      .then(() => {
        toast.success(`Deleted ${team.name}. Admins can restore it for 30 days.`);
        onOpenChange(false);
        void navigate({
          to: "/$workspace/settings/teams",
          params: { workspace: workspace.urlKey },
        });
      })
      .catch((err) => toast.error(errorText(err)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setTyped("");
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Delete {team.name}?</DialogTitle>
            <DialogDescription>
              The team, its issues, cycles and labels disappear for everyone. Admins can restore it
              from Administration → Teams for 30 days; after that it's removed for good.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delete-team-key">
              Type <span className="font-mono font-semibold">{team.key}</span> to confirm
            </Label>
            <Input
              id="delete-team-key"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={!matches || busy}>
              Delete team
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
