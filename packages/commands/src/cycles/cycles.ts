import { type Database, schema } from "@clyra/db";
import {
  type CycleSettingsInput,
  type CycleStats,
  type CycleUpdateInput,
  cycleSettingsSchema,
  cycleUpdateSchema,
  newId,
  planCycles,
  todayIn,
} from "@clyra/domain";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { historyAction } from "../shared/issue-history.ts";
import { MODELS, toSyncedCycle, toSyncedTeam } from "../shared/models.ts";
import { authorize, loadActor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { effectiveCyclesTeam } from "../team-hierarchy/index.ts";

type TeamRow = typeof schema.team.$inferSelect;
type CycleRow = typeof schema.cycle.$inferSelect;

const SETTING_COLUMNS = {
  enabled: "cyclesEnabled",
  durationWeeks: "cycleDurationWeeks",
  startDay: "cycleStartDay",
  cooldownWeeks: "cycleCooldownWeeks",
  upcomingCount: "cycleUpcomingCount",
  autoAddStarted: "cycleAutoAddStarted",
  autoAddCompleted: "cycleAutoAddCompleted",
  removeToBacklog: "cycleRemoveToBacklog",
  timeZone: "timeZone",
} as const satisfies Record<keyof CycleSettingsInput, keyof TeamRow>;

/** The team row lock serializes everything that reshapes a team's cycles. */
async function lockTeam(tx: Tx, workspaceId: string, teamId: string): Promise<TeamRow> {
  const [team] = await tx
    .select()
    .from(schema.team)
    .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
    .for("update");
  if (!team) throw new CommandError("not_found", "Team not found");
  return team;
}

const OPEN_TYPES = ["backlog", "unstarted", "started", "triage"] as const;

async function cycleStats(tx: Tx, cycleId: string): Promise<CycleStats> {
  const [row] = await tx
    .select({
      scope: sql<number>`count(*) filter (where ${schema.workflowState.type} <> 'canceled')::int`,
      started: sql<number>`count(*) filter (where ${schema.workflowState.type} = 'started')::int`,
      completed: sql<number>`count(*) filter (where ${schema.workflowState.type} = 'completed')::int`,
    })
    .from(schema.issue)
    .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
    .where(and(eq(schema.issue.cycleId, cycleId), isNull(schema.issue.deletedAt)));
  return row ?? { scope: 0, started: 0, completed: 0 };
}

/**
 * Moves a cycle's issues to `to` (null: out of any cycle), with a history entry each. `onlyOpen`
 * leaves completed and canceled issues where they are: a cycle keeps the work done in it.
 */
async function moveIssues(
  tx: Tx,
  team: TeamRow,
  from: string,
  to: string | null,
  onlyOpen: boolean,
  actorId: string | null,
  actions: PendingAction[],
) {
  const now = new Date();
  const conditions = [eq(schema.issue.cycleId, from), isNull(schema.issue.deletedAt)];
  if (onlyOpen)
    conditions.push(
      inArray(
        schema.issue.stateId,
        tx
          .select({ id: schema.workflowState.id })
          .from(schema.workflowState)
          // Sub-teams on this schedule (T22) bring issues in their own states.
          .where(inArray(schema.workflowState.type, OPEN_TYPES)),
      ),
    );
  const moved = await tx
    .update(schema.issue)
    .set({ cycleId: to, updatedAt: now })
    .where(and(...conditions))
    .returning({ id: schema.issue.id, teamId: schema.issue.teamId });
  if (!moved.length) return;
  const history = moved.map((m) => ({
    id: newId(),
    workspaceId: team.workspaceId,
    issueId: m.id,
    actorId,
    kind: "updated",
    changes: { cycleId: { from, to } },
  }));
  await tx.insert(schema.issueHistory).values(history);
  for (const [i, m] of moved.entries()) {
    actions.push({
      model: MODELS.issue,
      modelId: m.id,
      action: "U",
      syncGroups: [groups.team(m.teamId)],
      data: { cycleId: to, updatedAt: now.toISOString() },
    });
    const h = history[i];
    if (h) actions.push(historyAction(team.workspaceId, m.teamId, h));
  }
}

async function completeCycle(
  tx: Tx,
  team: TeamRow,
  c: CycleRow,
  patch: Partial<CycleRow>,
  actions: PendingAction[],
): Promise<CycleRow> {
  const now = new Date();
  const [done] = await tx
    .update(schema.cycle)
    .set({ ...patch, completedAt: now, stats: await cycleStats(tx, c.id), updatedAt: now })
    .where(eq(schema.cycle.id, c.id))
    .returning();
  if (!done) throw new Error("cycle vanished");
  actions.push({
    model: MODELS.cycle,
    modelId: c.id,
    action: "U",
    syncGroups: [groups.team(team.id)],
    data: {
      ...(patch.endsOn ? { endsOn: done.endsOn } : {}),
      completedAt: done.completedAt?.toISOString() ?? null,
      stats: done.stats,
      updatedAt: done.updatedAt.toISOString(),
    },
  });
  return done;
}

async function deleteCycle(
  tx: Tx,
  team: TeamRow,
  c: CycleRow,
  actorId: string | null,
  actions: PendingAction[],
  to: string | null = null,
) {
  await moveIssues(tx, team, c.id, to, false, actorId, actions);
  await tx.delete(schema.cycle).where(eq(schema.cycle.id, c.id));
  actions.push({
    model: MODELS.cycle,
    modelId: c.id,
    action: "D",
    syncGroups: [groups.team(team.id)],
  });
}

/**
 * Brings a team's cycles up to date for `today`, under the team row lock: completes cycles that
 * have ended (freezing their stats), lays out the schedule (keeping existing upcoming cycles and
 * their ids, re-dated if the settings changed), and moves unfinished issues of a completed cycle
 * into the next one. Running it twice in a row changes nothing the second time.
 */
export async function syncCycleSchedule(
  tx: Tx,
  team: TeamRow,
  today: string,
  actorId: string | null,
  actions: PendingAction[],
  /** Cycles were just switched (back) on: start a new schedule now instead of chaining on. */
  fresh = false,
) {
  const open = await tx
    .select()
    .from(schema.cycle)
    .where(and(eq(schema.cycle.teamId, team.id), isNull(schema.cycle.completedAt)))
    .orderBy(asc(schema.cycle.startsOn));

  const ended: CycleRow[] = [];
  for (const c of open.filter((c) => c.endsOn <= today))
    ended.push(await completeCycle(tx, team, c, {}, actions));

  const current = open.find((c) => c.startsOn <= today && c.endsOn > today);
  const upcoming = open.filter((c) => c.startsOn > today);
  let after = current?.endsOn ?? null;
  if (!after && !fresh) {
    const [last] = await tx
      .select({ endsOn: schema.cycle.endsOn })
      .from(schema.cycle)
      .where(and(eq(schema.cycle.teamId, team.id), isNotNull(schema.cycle.completedAt)))
      .orderBy(desc(schema.cycle.endsOn))
      .limit(1);
    after = last?.endsOn ?? null;
  }
  const slots = planCycles(
    {
      durationWeeks: team.cycleDurationWeeks,
      startDay: team.cycleStartDay,
      cooldownWeeks: team.cycleCooldownWeeks,
      upcomingCount: team.cycleUpcomingCount,
    },
    today,
    after,
  );

  const now = new Date();
  // Rows from before cycle_seq existed are covered by max(number).
  const [max] = await tx
    .select({ n: sql<number>`coalesce(max(${schema.cycle.number}), 0)::int` })
    .from(schema.cycle)
    .where(eq(schema.cycle.teamId, team.id));
  const firstNumber = Math.max(team.cycleSeq, max?.n ?? 0);
  let number = firstNumber;
  const live: CycleRow[] = current ? [current] : [];
  for (const [i, slot] of slots.entries()) {
    const existing = upcoming[i];
    if (existing) {
      if (existing.startsOn === slot.startsOn && existing.endsOn === slot.endsOn) {
        live.push(existing);
        continue;
      }
      const [moved] = await tx
        .update(schema.cycle)
        .set({ ...slot, updatedAt: now })
        .where(eq(schema.cycle.id, existing.id))
        .returning();
      if (!moved) throw new Error("cycle vanished");
      actions.push({
        model: MODELS.cycle,
        modelId: moved.id,
        action: "U",
        syncGroups: [groups.team(team.id)],
        data: { ...slot, updatedAt: now.toISOString() },
      });
      live.push(moved);
    } else {
      const [created] = await tx
        .insert(schema.cycle)
        .values({
          id: newId(),
          workspaceId: team.workspaceId,
          teamId: team.id,
          number: ++number,
          ...slot,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) throw new Error("insert failed");
      actions.push({
        model: MODELS.cycle,
        modelId: created.id,
        action: "I",
        syncGroups: [groups.team(team.id)],
        data: toSyncedCycle(created),
      });
      live.push(created);
    }
  }
  if (number > team.cycleSeq)
    await tx.update(schema.team).set({ cycleSeq: number }).where(eq(schema.team.id, team.id));
  // Fewer upcoming cycles wanted than exist: drop the furthest out.
  for (const c of upcoming.slice(slots.length)) await deleteCycle(tx, team, c, actorId, actions);

  for (const c of ended) {
    const next = live.find((l) => l.startsOn >= c.endsOn) ?? null;
    await moveIssues(tx, team, c.id, next?.id ?? null, true, actorId, actions);
  }
}

/**
 * Switching cycles off ends the running cycle today (its unfinished issues leave it) and removes
 * the upcoming ones. Completed cycles stay as history.
 */
async function stopCycles(
  tx: Tx,
  team: TeamRow,
  today: string,
  actorId: string | null,
  actions: PendingAction[],
  /** Where unfinished and upcoming work goes; none by default. */
  to: string | null = null,
) {
  const open = await tx
    .select()
    .from(schema.cycle)
    .where(and(eq(schema.cycle.teamId, team.id), isNull(schema.cycle.completedAt)))
    .orderBy(asc(schema.cycle.startsOn));
  for (const c of open) {
    if (c.startsOn > today) {
      await deleteCycle(tx, team, c, actorId, actions, to);
      continue;
    }
    // Started today: nothing happened in it yet, and it can't end on the day it starts.
    if (c.startsOn === today) {
      await deleteCycle(tx, team, c, actorId, actions, to);
      continue;
    }
    const endsOn = c.endsOn > today ? today : c.endsOn;
    await completeCycle(tx, team, c, endsOn !== c.endsOn ? { endsOn } : {}, actions);
    await moveIssues(tx, team, c.id, to, true, actorId, actions);
  }
}

export async function updateCycleSettings(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: CycleSettingsInput,
  now: Date = new Date(),
) {
  const patch = parse(cycleSettingsSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "workflow.manage", { teamId });
    const prev = await lockTeam(tx, workspaceId, teamId);
    // A sub-team follows its parent's schedule when the parent runs cycles (T22).
    if (patch.enabled && (await effectiveCyclesTeam(tx, teamId)) !== teamId)
      throw new CommandError(
        "validation",
        "This sub-team follows its parent team's cycles",
        "enabled",
      );
    const set: Partial<TeamRow> = {};
    for (const [k, v] of Object.entries(patch)) {
      const column = SETTING_COLUMNS[k as keyof CycleSettingsInput];
      if (prev[column] !== v) (set as Record<string, unknown>)[column] = v;
    }
    if (!Object.keys(set).length) return toSyncedTeam(prev);
    const [team] = await tx
      .update(schema.team)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");

    const actions: PendingAction[] = [
      {
        model: MODELS.team,
        modelId: teamId,
        action: "U",
        syncGroups: teamRowGroups(team),
        data: set,
      },
    ];
    const today = todayIn(team.timeZone, now);
    if (team.cyclesEnabled)
      await syncCycleSchedule(tx, team, today, ctx.principalId, actions, !prev.cyclesEnabled);
    else if (prev.cyclesEnabled) await stopCycles(tx, team, today, ctx.principalId, actions);
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedTeam(team);
  });
}

export async function updateCycle(
  ctx: CommandContext,
  workspaceId: string,
  cycleId: string,
  input: CycleUpdateInput,
) {
  const patch = parse(cycleUpdateSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [prev] = await tx
      .select()
      .from(schema.cycle)
      .where(and(eq(schema.cycle.id, cycleId), eq(schema.cycle.workspaceId, workspaceId)))
      .for("update");
    if (!prev || !actor.teamIds.has(prev.teamId))
      throw new CommandError("not_found", "Cycle not found");
    authorize(actor, "issue.write", { teamId: prev.teamId });
    if (actor.role === "guest") throw new CommandError("forbidden", "Guests can't edit cycles");
    const data = Object.fromEntries(
      Object.entries(patch).map(([k, v]) => [k, typeof v === "string" && !v ? null : v]),
    ) as CycleUpdateInput;
    const now = new Date();
    const [next] = await tx
      .update(schema.cycle)
      .set({ ...data, updatedAt: now })
      .where(eq(schema.cycle.id, cycleId))
      .returning();
    if (!next) throw new CommandError("not_found", "Cycle not found");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.cycle,
          modelId: cycleId,
          action: "U",
          syncGroups: [groups.team(prev.teamId)],
          data: { ...data, updatedAt: now.toISOString() },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedCycle(next);
  });
}

/**
 * The scheduler's pass over every team with cycles on. Each team is its own transaction, so one
 * bad team doesn't hold up the rest. Returns how many teams changed and which ones failed.
 */
export async function advanceCycles(
  db: Database,
  now: Date = new Date(),
  opts: { teamIds?: string[] } = {},
) {
  const teams = await db
    .select({ id: schema.team.id, workspaceId: schema.team.workspaceId })
    .from(schema.team)
    .where(
      and(
        eq(schema.team.cyclesEnabled, true),
        isNull(schema.team.deletedAt),
        // A retired team is frozen: no new cycles, no rollovers.
        isNull(schema.team.retiredAt),
        opts.teamIds ? inArray(schema.team.id, opts.teamIds) : undefined,
      ),
    );
  let changed = 0;
  const failed: { teamId: string; error: unknown }[] = [];
  for (const t of teams) {
    try {
      const n = await db.transaction(async (tx) => {
        const team = await lockTeam(tx, t.workspaceId, t.id);
        if (!team.cyclesEnabled) return 0;
        const actions: PendingAction[] = [];
        await syncCycleSchedule(tx, team, todayIn(team.timeZone, now), null, actions);
        await appendSyncActions(tx, team.workspaceId, null, actions);
        return actions.length;
      });
      if (n) changed++;
    } catch (error) {
      failed.push({ teamId: t.id, error });
    }
  }
  return { changed, failed };
}

/* ---- Issues in cycles ---- */

/**
 * A cycle an issue may be put in: the issue's team's, not completed and not over. Callers hold
 * the team row lock, which the scheduler and settings changes also take, so the answer holds
 * until commit.
 */
export async function requireCycle(tx: Tx, issueTeamId: string, cycleId: string, now = new Date()) {
  const teamId = await effectiveCyclesTeam(tx, issueTeamId);
  const [row] = await tx
    .select({ cycle: schema.cycle, timeZone: schema.team.timeZone })
    .from(schema.cycle)
    .innerJoin(schema.team, eq(schema.team.id, schema.cycle.teamId))
    .where(and(eq(schema.cycle.id, cycleId), eq(schema.cycle.teamId, teamId)));
  if (!row) throw new CommandError("validation", "Pick a cycle from this team", "cycleId");
  if (row.cycle.completedAt || row.cycle.endsOn <= todayIn(row.timeZone, now))
    throw new CommandError("validation", "This cycle has ended", "cycleId");
}

/**
 * The cycle an issue joins on its own when it reaches `type`, if the team asked for that: the
 * running cycle, or (started work during a cooldown) the next one. Completed work during a
 * cooldown joins none, since the last cycle's numbers are already final. Callers hold the team
 * row lock (see requireCycle).
 */
export async function autoCycle(
  tx: Tx,
  teamId: string,
  type: string,
  now = new Date(),
): Promise<string | null> {
  if (type !== "started" && type !== "completed") return null;
  const cyclesTeam = await effectiveCyclesTeam(tx, teamId);
  const [team] = await tx.select().from(schema.team).where(eq(schema.team.id, cyclesTeam));
  if (!team?.cyclesEnabled) return null;
  if (type === "started" ? !team.cycleAutoAddStarted : !team.cycleAutoAddCompleted) return null;
  const today = todayIn(team.timeZone, now);
  const [next] = await tx
    .select({ id: schema.cycle.id, startsOn: schema.cycle.startsOn })
    .from(schema.cycle)
    .where(
      and(
        eq(schema.cycle.teamId, teamId),
        isNull(schema.cycle.completedAt),
        gt(schema.cycle.endsOn, today),
      ),
    )
    .orderBy(asc(schema.cycle.startsOn))
    .limit(1);
  if (!next) return null;
  if (next.startsOn <= today || type === "started") return next.id;
  return null;
}

export async function cycleIsClosed(tx: Tx, cycleId: string): Promise<boolean> {
  const [c] = await tx
    .select({ completedAt: schema.cycle.completedAt })
    .from(schema.cycle)
    .where(eq(schema.cycle.id, cycleId));
  return !c || c.completedAt !== null;
}

/** The running cycle, else the next one; null when the team has none open. */
export async function openCycle(
  tx: Tx,
  issueTeamId: string,
  now = new Date(),
): Promise<string | null> {
  const teamId = await effectiveCyclesTeam(tx, issueTeamId);
  const [team] = await tx.select().from(schema.team).where(eq(schema.team.id, teamId));
  if (!team?.cyclesEnabled) return null;
  const [next] = await tx
    .select({ id: schema.cycle.id })
    .from(schema.cycle)
    .where(
      and(
        eq(schema.cycle.teamId, teamId),
        isNull(schema.cycle.completedAt),
        gt(schema.cycle.endsOn, todayIn(team.timeZone, now)),
      ),
    )
    .orderBy(asc(schema.cycle.startsOn))
    .limit(1);
  return next?.id ?? null;
}

/**
 * A team joining a parent that runs cycles (T23): its running cycle closes, its upcoming ones go,
 * and their unfinished work moves to `to` (the parent's open cycle). Past cycles stay as history.
 * Turns the team's own cycles off. Returns how many open cycles it folded.
 */
export async function foldTeamCycles(
  tx: Tx,
  teamId: string,
  to: string | null,
  actorId: string | null,
  actions: PendingAction[],
  now = new Date(),
): Promise<number> {
  const [team] = await tx
    .update(schema.team)
    .set({ cyclesEnabled: false, updatedAt: now })
    .where(eq(schema.team.id, teamId))
    .returning();
  if (!team) throw new CommandError("not_found", "Team not found");
  const open = await tx.$count(
    schema.cycle,
    and(eq(schema.cycle.teamId, teamId), isNull(schema.cycle.completedAt)),
  );
  await stopCycles(tx, team, todayIn(team.timeZone, now), actorId, actions, to);
  actions.push({
    model: MODELS.team,
    modelId: teamId,
    action: "U",
    syncGroups: teamRowGroups(team),
    data: { cyclesEnabled: false },
  });
  return open;
}
