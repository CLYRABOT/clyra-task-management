import { cycleName, cyclePhase, type SyncedCycle } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Link } from "@tanstack/react-router";
import { Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  CrossTeamIssueList,
  CycleIcon,
  cycleElapsed,
  cycleRange,
  openCreateIssue,
  TeamIcon,
  updateCycle,
  useCycleIssues,
  useIssueLookups,
  useIssueProgress,
  useTeamByKey,
  useTeamCycles,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { CycleNumbers, CycleProgressBar, daysLeftLabel } from "../components/cycle-stats.tsx";

export function CyclePage({ teamKey, number }: { teamKey: string; number: number }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  const cycles = useTeamCycles(team);
  const cycle = [cycles.current, ...cycles.upcoming, ...cycles.past].find(
    (c) => c?.number === number,
  );
  const issues = useCycleIssues(cycle?.id);
  const live = useIssueProgress(issues);
  const lookups = useIssueLookups(workspace.id);
  const sorted = useMemo(
    () => [...issues].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [issues],
  );
  if (!team) return null;
  const phase = cycle ? cyclePhase(cycle, cycles.today) : null;
  const canEdit = workspace.role !== "guest";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          cycle &&
          phase !== "past" &&
          canEdit && (
            <Button
              size="xs"
              variant="outline"
              className="h-7 gap-1.5"
              aria-label="New issue in this cycle"
              onClick={() => openCreateIssue({ teamId: team.id, cycleId: cycle.id })}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New issue
            </Button>
          )
        }
      >
        <TeamIcon team={team} />
        <span className="hidden font-medium sm:inline">{team.name}</span>
        <span className="hidden text-muted-foreground sm:inline">›</span>
        <Link
          to="/$workspace/team/$teamKey/cycles"
          params={{ workspace: workspace.urlKey, teamKey: team.key }}
          className="text-muted-foreground hover:text-foreground"
        >
          Cycles
        </Link>
        <span className="text-muted-foreground">›</span>
        <h1 className="truncate font-medium">{cycle ? cycleName(cycle) : `Cycle ${number}`}</h1>
        {cycle && <FavoriteButton target={{ kind: "cycle", cycleId: cycle.id }} />}
      </PageHeader>

      {!cycle || !phase ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <RefreshCw className="size-5 text-muted-foreground" aria-hidden="true" />
          <p className="text-[13px] text-muted-foreground">This cycle doesn't exist.</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-4 border-b px-4 py-5 md:px-6">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <CycleIcon
                phase={phase}
                progress={cycleElapsed(cycle, cycles.today)}
                className="size-4"
              />
              <span className="text-muted-foreground">{cycleRange(cycle)}</span>
              <span className="text-muted-foreground" aria-hidden="true">
                ·
              </span>
              <span className="text-muted-foreground">{daysLeftLabel(cycle, cycles.today)}</span>
            </div>
            {canEdit && <CycleNameField cycle={cycle} />}
            {phase !== "upcoming" && (
              <>
                <CycleProgressBar stats={cycle.stats ?? live} className="max-w-xl" />
                <CycleNumbers stats={cycle.stats ?? live} />
              </>
            )}
          </div>
          {sorted.length === 0 ? (
            <p className="px-6 py-8 text-center text-[13px] text-muted-foreground">
              {phase === "past" && cycle.stats?.scope
                ? "Issues closed more than 30 days ago aren't loaded on this device."
                : "No issues in this cycle yet. Add one from an issue's Cycle field."}
            </p>
          ) : (
            <CrossTeamIssueList issues={sorted} lookups={lookups} workspaceKey={workspace.urlKey} />
          )}
        </div>
      )}
    </div>
  );
}

/** Optional name, saved on blur or Enter; empty goes back to "Cycle N". */
function CycleNameField({ cycle }: { cycle: SyncedCycle }) {
  const [value, setValue] = useState(cycle.name ?? "");
  useEffect(() => setValue(cycle.name ?? ""), [cycle.name]);
  const save = () => {
    const next = value.trim() || null;
    if (next !== cycle.name) void updateCycle(cycle.workspaceId, cycle.id, { name: next });
  };
  return (
    <Input
      aria-label="Cycle name"
      placeholder={`Cycle ${cycle.number}: add a name`}
      value={value}
      maxLength={80}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setValue(cycle.name ?? "");
          e.currentTarget.blur();
        }
      }}
      className="h-8 max-w-md border-transparent px-1.5 text-base font-semibold shadow-none hover:border-input focus-visible:border-input"
    />
  );
}
