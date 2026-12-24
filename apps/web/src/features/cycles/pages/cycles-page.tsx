import {
  type CycleStats,
  cycleName,
  cycleSuccess,
  type SyncedCycle,
  type SyncedTeam,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Link } from "@tanstack/react-router";
import { RefreshCw, Settings2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  CycleIcon,
  cycleElapsed,
  cycleRange,
  shortDate,
  type TeamCycles,
  TeamIcon,
  useCanManageTeam,
  useCycleIssues,
  useIssueProgress,
  useTeamByKey,
  useTeamCycles,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { CycleSettingsDialog } from "../components/cycle-settings-dialog.tsx";
import { CycleNumbers, CycleProgressBar, daysLeftLabel } from "../components/cycle-stats.tsx";

/** How many past cycles the capacity estimate averages over. */
const VELOCITY_WINDOW = 3;

export function CyclesPage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const cycles = useTeamCycles(team);
  const canManage = useCanManageTeam(team, workspace.role);
  if (!team) return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          team.cyclesEnabled &&
          canManage && (
            <Button
              size="xs"
              variant="outline"
              className="h-7 gap-1.5"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings2 className="size-3.5" aria-hidden="true" />
              Settings
            </Button>
          )
        }
      >
        <TeamIcon team={team} />
        <span className="font-medium">{team.name}</span>
        <span className="text-muted-foreground">›</span>
        <h1 className="font-medium">Cycles</h1>
      </PageHeader>

      {!team.cyclesEnabled && cycles.past.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle shadow-xs">
            <RefreshCw className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="max-w-sm">
            <h2 className="text-sm font-semibold">Cycles</h2>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              Cycles are repeating sprints of one to eight weeks. Plan what the team takes on, see
              how much of it gets done, and let unfinished work roll into the next cycle on its own.
            </p>
          </div>
          {canManage && (
            <Button size="sm" className="h-8" onClick={() => setSettingsOpen(true)}>
              Enable cycles
            </Button>
          )}
        </div>
      ) : (
        <CycleOverview team={team} cycles={cycles} />
      )}
      <CycleSettingsDialog team={team} open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

function CycleOverview({ team, cycles }: { team: SyncedTeam; cycles: TeamCycles }) {
  const { current, upcoming, past, today } = cycles;
  const velocity = useMemo(() => {
    const recent = past.slice(0, VELOCITY_WINDOW).filter((c) => c.stats);
    if (!recent.length) return null;
    return recent.reduce((sum, c) => sum + (c.stats?.completed ?? 0), 0) / recent.length;
  }, [past]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-6 md:px-8">
        {!team.cyclesEnabled && (
          <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
            Cycles are turned off for this team. Past cycles stay here for reference.
          </p>
        )}
        {team.cyclesEnabled && (
          <Section title="Current">
            {current ? (
              <CurrentCycle cycle={current} team={team} today={today} />
            ) : (
              <p className="rounded-lg border px-4 py-3 text-[13px] text-muted-foreground">
                Cooldown.{" "}
                {upcoming[0]
                  ? `The next cycle starts ${shortDate(upcoming[0].startsOn)}.`
                  : "No cycle is planned yet."}
              </p>
            )}
          </Section>
        )}
        {upcoming.length > 0 && (
          <Section title="Upcoming">
            <ul aria-label="Upcoming cycles" className="divide-y rounded-lg border">
              {upcoming.map((c) => (
                <UpcomingRow key={c.id} cycle={c} team={team} velocity={velocity} />
              ))}
            </ul>
          </Section>
        )}
        {past.length > 0 && (
          <Section title="Past">
            <ul aria-label="Past cycles" className="divide-y rounded-lg border">
              {past.map((c) => (
                <PastRow key={c.id} cycle={c} team={team} />
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={`${title} cycles`} className="flex flex-col gap-2">
      <h2 className="text-[13px] font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function CycleLink({
  cycle,
  team,
  className,
  children,
}: {
  cycle: SyncedCycle;
  team: SyncedTeam;
  className?: string;
  children: ReactNode;
}) {
  const workspace = useCurrentWorkspace();
  return (
    <Link
      to="/$workspace/team/$teamKey/cycle/$number"
      params={{ workspace: workspace.urlKey, teamKey: team.key, number: String(cycle.number) }}
      className={className}
    >
      {children}
    </Link>
  );
}

function CurrentCycle({
  cycle,
  team,
  today,
}: {
  cycle: SyncedCycle;
  team: SyncedTeam;
  today: string;
}) {
  const issues = useCycleIssues(cycle.id);
  const stats = useIssueProgress(issues);
  return (
    <CycleLink
      cycle={cycle}
      team={team}
      className="flex flex-col gap-4 rounded-lg border p-4 transition-colors hover:bg-accent/40"
    >
      <div className="flex flex-wrap items-center gap-2">
        <CycleIcon phase="current" progress={cycleElapsed(cycle, today)} className="size-4" />
        <span className="font-medium">{cycleName(cycle)}</span>
        <span className="text-[13px] text-muted-foreground">{cycleRange(cycle)}</span>
        <span className="ml-auto text-[12px] text-muted-foreground">
          {daysLeftLabel(cycle, today)}
        </span>
      </div>
      <CycleProgressBar stats={stats} />
      <CycleNumbers stats={stats} />
    </CycleLink>
  );
}

function UpcomingRow({
  cycle,
  team,
  velocity,
}: {
  cycle: SyncedCycle;
  team: SyncedTeam;
  velocity: number | null;
}) {
  const issues = useCycleIssues(cycle.id);
  const { scope } = useIssueProgress(issues);
  const capacity = velocity ? Math.round((scope / velocity) * 100) : null;
  return (
    <li>
      <CycleLink
        cycle={cycle}
        team={team}
        className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/40"
      >
        <CycleIcon phase="upcoming" />
        <span className="font-medium">{cycleName(cycle)}</span>
        <span className="text-muted-foreground">{cycleRange(cycle)}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">
          {scope} {scope === 1 ? "issue" : "issues"}
        </span>
        {capacity !== null && (
          <span
            className="w-24 text-right text-[12px] text-muted-foreground tabular-nums"
            title={`Compared with the ${VELOCITY_WINDOW} most recent cycles`}
          >
            {capacity}% capacity
          </span>
        )}
      </CycleLink>
    </li>
  );
}

function PastRow({ cycle, team }: { cycle: SyncedCycle; team: SyncedTeam }) {
  const stats: CycleStats = cycle.stats ?? { scope: 0, started: 0, completed: 0 };
  const success = cycleSuccess(stats);
  return (
    <li>
      <CycleLink
        cycle={cycle}
        team={team}
        className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/40"
      >
        <CycleIcon phase="past" />
        <span className="font-medium">{cycleName(cycle)}</span>
        <span className="text-muted-foreground">{cycleRange(cycle)}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">
          {stats.completed}/{stats.scope} done
        </span>
        <span className="w-24 text-right text-[12px] text-muted-foreground tabular-nums">
          {success === null ? "–" : `${Math.round(success * 100)}% success`}
        </span>
      </CycleLink>
    </li>
  );
}
