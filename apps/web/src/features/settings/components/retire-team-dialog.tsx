/** Retire a team (T11): decide what happens to its open issues, then freeze it. */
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
import { useMemo, useState } from "react";
import { retireTeam, useIssues, useWorkflowStates } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const OPEN = new Set(["triage", "backlog", "unstarted", "started"]);

export function RetireTeamDialog({
  team,
  open,
  onOpenChange,
  onMoveInstead,
}: {
  team: SyncedTeam;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens "Move all issues", the other way to clear the team before retiring it. */
  onMoveInstead: () => void;
}) {
  const workspace = useCurrentWorkspace();
  const issues = useIssues({ workspaceId: workspace.id, teamId: team.id });
  const states = useWorkflowStates(team.id);
  const openCount = useMemo(() => {
    const openIds = new Set(states.filter((s) => OPEN.has(s.type)).map((s) => s.id));
    return issues.filter((i) => openIds.has(i.stateId)).length;
  }, [issues, states]);
  const [choice, setChoice] = useState<"cancel" | "keep">("cancel");
  const [busy, setBusy] = useState(false);
  const retire = () => {
    setBusy(true);
    retireTeam(workspace.id, team.id, openCount ? choice : "keep")
      .then(() => {
        toast.success(`${team.name} is retired`);
        onOpenChange(false);
      })
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setBusy(false));
  };
  const option = (value: "cancel" | "keep", label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 has-[:checked]:border-primary">
      <input
        type="radio"
        name="open-issues"
        value={value}
        checked={choice === value}
        onChange={() => setChoice(value)}
        className="mt-0.5 accent-primary"
      />
      <span>
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Retire {team.name}?</DialogTitle>
          <DialogDescription>
            A retired team leaves the sidebar and pickers. Its issues stay readable through links
            and search, but nothing in it can change until it's restored.
          </DialogDescription>
        </DialogHeader>
        {openCount > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[13px]">
              {openCount === 1 ? "1 issue is still open." : `${openCount} issues are still open.`}{" "}
              What should happen to {openCount === 1 ? "it" : "them"}?
            </legend>
            {option("cancel", "Cancel them", "They move to the team's canceled status.")}
            {option("keep", "Leave them as they are", "They stay open, frozen with the team.")}
            <button
              type="button"
              className="w-fit text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => {
                onOpenChange(false);
                onMoveInstead();
              }}
            >
              Move them to another team first
            </button>
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={retire}>
            Retire team
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
