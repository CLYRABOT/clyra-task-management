/**
 * Team settings → Team hierarchy (Batch 3 T25): the parent team, sub-teams, and what a sub-team
 * takes from its parent. The server re-checks every rule (depth, loops, membership, privacy).
 */
import {
  COMMUNITY_MAX_TEAM_DEPTH,
  type SyncedTeam,
  teamDescendants,
  teamParentProblem,
} from "@clyra/domain";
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
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import {
  SelectPicker,
  setTeamInheritance,
  setTeamParent,
  setTeamSubAccess,
  TeamIcon,
  TeamPreview,
  useTeams,
} from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ConvertTeamDialog } from "./convert-team-dialog.tsx";

const NONE = "none";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function TeamHierarchySection({
  team,
  canManage,
}: {
  team: SyncedTeam;
  canManage: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState<string | null>(null);
  const [unnesting, setUnnesting] = useState(false);
  const parentId = useId();
  const inheritId = useId();
  const accessId = useId();
  const parent = teams.find((t) => t.id === team.parentId);
  const subTeams = teams.filter((t) => t.parentId === team.id);
  const below = new Set(teamDescendants(teams, team.id));
  // Offer only parents the server would take, so the picker doesn't promise what it refuses.
  const candidates = teams.filter(
    (t) =>
      t.id !== team.id &&
      !below.has(t.id) &&
      !t.retiredAt &&
      (t.id === team.parentId ||
        !teamParentProblem(teams, team.id, t.id, COMMUNITY_MAX_TEAM_DEPTH)),
  );

  const run = async (work: Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work;
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Team hierarchy">
      <h2 className="mb-2 text-sm font-semibold">Team hierarchy</h2>
      <div className="divide-y overflow-hidden rounded-lg border">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <Label htmlFor={parentId} className="text-[13px] font-medium">
              Parent team
            </Label>
            <p className="text-xs text-muted-foreground">
              {parent
                ? `A sub-team of ${parent.name}: its members are on ${parent.name} too`
                : "A top-level team"}
            </p>
          </div>
          <SelectPicker
            searchPlaceholder="Search teams…"
            label="Parent team"
            id={parentId}
            className="h-8 w-48"
            value={team.parentId ?? NONE}
            disabled={!canManage || busy || subTeams.length > 0}
            options={[
              { value: NONE, label: "No parent team" },
              ...candidates.map((t) => ({
                value: t.id,
                label: t.name,
                keywords: [t.key],
                icon: <TeamIcon team={t} />,
                preview: <TeamPreview team={t} />,
              })),
            ]}
            onChange={(v) => {
              // The picker reports a pick of the current value too; a select wouldn't.
              if (v === (team.parentId ?? NONE)) return;
              const next = v === NONE ? null : v;
              // A top-level team becoming a sub-team has conflicts to resolve first (T23).
              if (next && !team.parentId) return setConverting(next);
              // Leaving the parent changes statuses, labels and cycles: confirm first (T24).
              if (!next) return setUnnesting(true);
              const name = teams.find((t) => t.id === next)?.name;
              void run(
                setTeamParent(workspace.id, team.id, next),
                next ? `${team.name} is now under ${name}` : `${team.name} has no parent team`,
              );
            }}
          />
        </div>
        {team.parentId && (
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor={inheritId} className="text-[13px] font-medium">
                Use the parent's statuses
              </Label>
              <p className="text-xs text-muted-foreground">
                Issues move to the same kind of status when this changes
              </p>
            </div>
            <Switch
              id={inheritId}
              checked={team.inheritStates}
              disabled={!canManage || busy}
              onCheckedChange={(on) =>
                void run(
                  setTeamInheritance(workspace.id, team.id, { inheritStates: on }),
                  on
                    ? `${team.name} uses ${parent?.name}'s statuses`
                    : `${team.name} uses its own statuses`,
                )
              }
            />
          </div>
        )}
        {team.parentId && team.private && (
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor={accessId} className="text-[13px] font-medium">
                Visible to {parent?.name ?? "parent"} members
              </Label>
              <p className="text-xs text-muted-foreground">
                Members of the parent team can see this team and join it
              </p>
            </div>
            <Switch
              id={accessId}
              checked={team.subAccess === "restricted"}
              disabled={!canManage || busy}
              onCheckedChange={(on) =>
                void run(
                  setTeamSubAccess(workspace.id, team.id, on ? "restricted" : "private"),
                  on ? "Parent team members can see it" : "Only team members can see it",
                )
              }
            />
          </div>
        )}
        <div className="px-4 py-3">
          <p className="text-[13px] font-medium">Sub-teams</p>
          {subTeams.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {team.parentId
                ? "Sub-teams can't have sub-teams of their own"
                : "None yet. Create a team with this one as its parent."}
            </p>
          ) : (
            <ul aria-label="Sub-teams" className="mt-1 flex flex-col gap-1">
              {subTeams.map((t) => (
                <li key={t.id}>
                  <Link
                    to="/$workspace/settings/teams/$teamKey"
                    params={{ workspace: workspace.urlKey, teamKey: t.key }}
                    className="inline-flex items-center gap-2 rounded px-1 py-0.5 text-[13px] hover:bg-subtle"
                  >
                    <TeamIcon team={t} />
                    {t.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Dialog open={unnesting} onOpenChange={setUnnesting}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Remove {team.name} from {parent?.name ?? "its parent"}?
            </DialogTitle>
            <DialogDescription>
              {team.name} becomes a top-level team. Its members stay on both teams.
            </DialogDescription>
          </DialogHeader>
          <ul
            aria-label="What changes"
            className="list-disc pl-5 text-[13px] text-muted-foreground"
          >
            {team.inheritStates && (
              <li>Issues move from {parent?.name}'s statuses to the team's own, by kind.</li>
            )}
            <li>
              {parent?.name}'s labels on its issues become labels of {team.name}.
            </li>
            <li>Unfinished issues in {parent?.name}'s cycles leave them.</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnnesting(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setUnnesting(false);
                void run(
                  setTeamParent(workspace.id, team.id, null),
                  `${team.name} has no parent team`,
                );
              }}
            >
              Remove from parent
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConvertTeamDialog
        team={team}
        parentId={converting}
        onOpenChange={(open) => !open && setConverting(null)}
      />
    </section>
  );
}
