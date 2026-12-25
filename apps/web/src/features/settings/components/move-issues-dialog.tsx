/** Move every issue of a team to another team (T12), with live progress from the job. */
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useEffect, useState } from "react";
import { TeamIcon, useActiveTeams } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { getIssueMove, startIssueMove, type TeamIssueMove } from "../data/admin-teams.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function MoveIssuesDialog({
  team,
  issueCount,
  open,
  onOpenChange,
}: {
  team: SyncedTeam;
  issueCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useCurrentWorkspace();
  const teams = useActiveTeams(workspace.id).filter((t) => t.id !== team.id);
  const [target, setTarget] = useState("");
  const [move, setMove] = useState<TeamIssueMove | null>(null);
  const [busy, setBusy] = useState(false);
  const targetName = teams.find((t) => t.id === target)?.name ?? "the other team";

  const moveId = move?.id;
  const running = move?.status === "running";
  useEffect(() => {
    if (!moveId || !running) return;
    const timer = setInterval(() => {
      getIssueMove(workspace.id, moveId)
        .then((m) => {
          setMove(m);
          if (m.status === "done")
            toast.success(
              m.failed
                ? `Moved ${m.moved} issues; ${m.failed} couldn't move`
                : `Moved ${m.moved} ${m.moved === 1 ? "issue" : "issues"} to ${targetName}`,
            );
          if (m.status === "failed") toast.error(m.error ?? "The move stopped");
        })
        .catch(() => {});
    }, 800);
    return () => clearInterval(timer);
  }, [moveId, running, workspace.id, targetName]);

  const start = () => {
    setBusy(true);
    startIssueMove(workspace.id, team.id, target)
      .then(setMove)
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setBusy(false));
  };
  const close = (next: boolean) => {
    // Closing doesn't stop the job; the move carries on in the background.
    onOpenChange(next);
    if (!next) {
      setMove(null);
      setTarget("");
    }
  };
  const pct = move?.total ? Math.round(((move.moved + move.failed) / move.total) * 100) : 0;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move all issues</DialogTitle>
          <DialogDescription>
            Every issue in {team.name} moves to the team you pick and gets that team's identifier;
            old identifiers keep working. Statuses map by type, and team labels to labels of the
            same name.
          </DialogDescription>
        </DialogHeader>
        {move ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            <div
              role="progressbar"
              aria-label="Moving issues"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-2 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-[13px] text-muted-foreground">
              {move.status === "done"
                ? `Done: ${move.moved} moved${move.failed ? `, ${move.failed} couldn't move` : ""}.`
                : move.status === "failed"
                  ? (move.error ?? "The move stopped.")
                  : `Moved ${move.moved} of ${move.total}…`}
            </p>
          </div>
        ) : (
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger aria-label="Move to team" className="w-full">
              <SelectValue placeholder="Pick a team" />
            </SelectTrigger>
            <SelectContent>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  <TeamIcon team={t} />
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <DialogFooter>
          {move ? (
            <Button onClick={() => close(false)}>{running ? "Hide" : "Done"}</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button disabled={!target || busy} onClick={start}>
                Move {issueCount} {issueCount === 1 ? "issue" : "issues"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
