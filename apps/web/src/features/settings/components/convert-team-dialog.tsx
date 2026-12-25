/**
 * Convert a team into a sub-team (Batch 3 T23). The server's dry run lists the conflicts; this
 * dialog collects a choice for each and applies them together.
 */
import type { SubTeamPlan, SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { convertToSubTeam, subTeamPlanQuery } from "../data/admin-teams.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ConvertTeamDialog({
  team,
  parentId,
  onOpenChange,
}: {
  team: SyncedTeam;
  /** The chosen parent; null keeps the dialog closed. */
  parentId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useCurrentWorkspace();
  const plan = useQuery({
    ...subTeamPlanQuery(workspace.id, team.id, parentId ?? ""),
    enabled: !!parentId,
  });
  return (
    <Dialog open={!!parentId} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Make {team.name} a sub-team{plan.data ? ` of ${plan.data.parent.name}` : ""}
          </DialogTitle>
          <DialogDescription>
            Review what changes. Nothing happens until you convert.
          </DialogDescription>
        </DialogHeader>
        {plan.isPending && <p className="text-[13px] text-muted-foreground">Checking the teams…</p>}
        {plan.error && <p className="text-[13px] text-destructive">{errorText(plan.error)}</p>}
        {plan.data && (
          <Steps
            key={plan.data.parent.id}
            team={team}
            plan={plan.data}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  team,
  plan,
  onDone,
}: {
  team: SyncedTeam;
  plan: SubTeamPlan;
  onDone: () => void;
}) {
  const workspace = useCurrentWorkspace();
  const [addMembers, setAddMembers] = useState(false);
  const [inherit, setInherit] = useState(true);
  const [stateMap, setStateMap] = useState<Record<string, string>>({});
  const [labels, setLabels] = useState<Record<string, "merge" | "rename">>({});
  const [busy, setBusy] = useState(false);
  const membersId = useId();
  const inheritId = useId();
  useEffect(() => {
    setStateMap(Object.fromEntries(plan.states.map((s) => [s.id, s.suggestedId])));
    setLabels(Object.fromEntries(plan.labels.map((l) => [l.id, "merge" as const])));
  }, [plan]);

  if (plan.blockers.length)
    return (
      <>
        <ul aria-label="Blockers" className="list-disc pl-5 text-[13px] text-destructive">
          {plan.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Close
          </Button>
        </DialogFooter>
      </>
    );

  const blocked = plan.missingMembers.length > 0 && !addMembers;
  const convert = async () => {
    setBusy(true);
    try {
      await convertToSubTeam(workspace.id, team.id, {
        parentId: plan.parent.id,
        inheritStates: inherit,
        stateMap: inherit ? stateMap : {},
        labels,
        addMembers,
      });
      toast.success(`${team.name} is now a sub-team of ${plan.parent.name}`);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-5">
        {plan.missingMembers.length > 0 && (
          <Step title="Members">
            <p className="text-xs text-muted-foreground">
              Sub-team members are on the parent team.{" "}
              {plan.missingMembers.map((m) => m.name).join(", ")}{" "}
              {plan.missingMembers.length === 1 ? "isn't" : "aren't"} on {plan.parent.name}.
            </p>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={membersId} className="text-[13px]">
                Add {plural(plan.missingMembers.length, "member")} to {plan.parent.name}
              </Label>
              <Switch id={membersId} checked={addMembers} onCheckedChange={setAddMembers} />
            </div>
          </Step>
        )}
        <Step title="Statuses">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={inheritId} className="text-[13px]">
              Use {plan.parent.name}'s statuses
            </Label>
            <Switch id={inheritId} checked={inherit} onCheckedChange={setInherit} />
          </div>
          {inherit ? (
            <ul aria-label="Status mapping" className="flex flex-col gap-1.5">
              {plan.states.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="min-w-0 truncate">
                    {s.name}
                    <span className="text-muted-foreground">
                      {" "}
                      · {plural(s.issueCount, "issue")}
                    </span>
                  </span>
                  <Select
                    value={stateMap[s.id] ?? s.suggestedId}
                    onValueChange={(v) => setStateMap((m) => ({ ...m, [s.id]: v }))}
                  >
                    <SelectTrigger
                      aria-label={`${s.name} becomes`}
                      className="h-7 w-40 text-[13px]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {plan.parentStates.map((p) => (
                        <SelectItem key={p.id} value={p.id} className="text-[13px]">
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{team.name} keeps its own statuses.</p>
          )}
        </Step>
        {plan.labels.length > 0 && (
          <Step title="Labels with the same name">
            <ul aria-label="Duplicate labels" className="flex flex-col gap-1.5">
              {plan.labels.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="min-w-0 truncate">
                    {l.name}
                    <span className="text-muted-foreground">
                      {" "}
                      · {plural(l.issueCount, "issue")}
                    </span>
                  </span>
                  <Select
                    value={labels[l.id] ?? "merge"}
                    onValueChange={(v) =>
                      setLabels((m) => ({ ...m, [l.id]: v as "merge" | "rename" }))
                    }
                  >
                    <SelectTrigger
                      aria-label={`What happens to ${l.name}`}
                      className="h-7 w-40 text-[13px]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="merge" className="text-[13px]">
                        Merge into parent's
                      </SelectItem>
                      <SelectItem value="rename" className="text-[13px]">
                        Keep both ({l.name} ({team.key}))
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </li>
              ))}
            </ul>
          </Step>
        )}
        {plan.cycles && (
          <Step title="Cycles">
            <p className="text-xs text-muted-foreground">
              {team.name} will follow {plan.parent.name}'s cycles.{" "}
              {plan.cycles.open.length
                ? `Its current cycle closes and upcoming ones are removed; their unfinished issues ${
                    plan.cycles.target
                      ? `move to ${plan.cycles.target.name ?? `Cycle ${plan.cycles.target.number}`}`
                      : "leave the cycle"
                  }. Past cycles stay.`
                : "It has no open cycles."}
            </p>
          </Step>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void convert()} disabled={busy || blocked}>
          Convert to sub-team
        </Button>
      </DialogFooter>
    </>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-[13px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}
