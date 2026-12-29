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
import { toast } from "@clyra/ui/components/sonner";
import { useEffect, useState } from "react";
import { SelectPicker, TeamIcon, TeamPreview, useActiveTeams } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { getIssueMove, startIssueMove, type TeamIssueMove } from "../data/admin-teams.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/** The move the dialog started, polled while the job runs; toasts the outcome when it ends. */
function useIssueMoveProgress(workspaceId: string, targetName: string) {
  const [move, setMove] = useState<TeamIssueMove | null>(null);
  const moveId = move?.id;
  const running = move?.status === "running";
  useEffect(() => {
    if (!moveId || !running) return;
    const timer = setInterval(() => {
      getIssueMove(workspaceId, moveId)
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
  }, [moveId, running, workspaceId, targetName]);
  return { move, setMove, running };
}

function progressText(move: TeamIssueMove) {
  if (move.status === "done")
    return `Done: ${move.moved} moved${move.failed ? `, ${move.failed} couldn't move` : ""}.`;
  if (move.status === "failed") return move.error ?? "The move stopped.";
  return `Moved ${move.moved} of ${move.total}…`;
}

function MoveProgress({ move }: { move: TeamIssueMove }) {
  const done = move.moved + move.failed;
  const pct = move.total ? Math.min(100, Math.round((done / move.total) * 100)) : 0;
  return (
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
      <p className="text-[13px] text-muted-foreground">{progressText(move)}</p>
    </div>
  );
}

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
  const targetName = teams.find((t) => t.id === target)?.name ?? "the other team";
  const { move, setMove, running } = useIssueMoveProgress(workspace.id, targetName);
  const [busy, setBusy] = useState(false);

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
          <MoveProgress move={move} />
        ) : (
          <SelectPicker
            searchPlaceholder="Search teams…"
            label="Move to team"
            placeholder="Pick a team"
            className="w-full"
            value={target || null}
            onChange={setTarget}
            options={teams.map((t) => ({
              value: t.id,
              label: t.name,
              keywords: [t.key],
              icon: <TeamIcon team={t} />,
              preview: <TeamPreview team={t} />,
            }))}
          />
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
