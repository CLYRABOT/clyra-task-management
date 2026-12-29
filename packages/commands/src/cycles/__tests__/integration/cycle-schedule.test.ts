import { createDb, runMigrations, schema } from "@clyra/db";
import { addDays, todayIn, weekdayOf } from "@clyra/domain";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { advanceCycles, updateCycle, updateCycleSettings, updateIssue } from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const DAY = 86_400_000;

describe.skipIf(!url)("Cycles: the team's schedule", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let guest: Person;
  let keys = 0;

  const cyclesOf = (teamId: string) =>
    db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(asc(schema.cycle.number));
  const openNumbers = async (teamId: string) =>
    (await cyclesOf(teamId)).filter((c) => !c.completedAt).map((c) => c.number);
  const cycleOf = async (issueId: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, issueId)))[0]?.cycleId;
  const stateOf = async (teamId: string, type: string) => {
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId));
    const s = states.find((x) => x.type === type);
    if (!s) throw new Error(`no ${type} state`);
    return s.id;
  };

  /** A team of its own, with a unique key in the shared workspace. */
  const aFreshTeam = async () => {
    keys += 1;
    return (await world.aTeam(`Team ${keys}`, `CY${keys}`)).id;
  };

  /**
   * A team running one-week cycles that started yesterday, whatever today is. (A cycle that
   * starts on the day cycles are switched off is removed, not completed, so a fixed weekday
   * would fail once a week.)
   */
  const aTeamRunningCycles = async () => {
    const teamId = await aFreshTeam();
    const team = await updateCycleSettings(world.owner.as, world.workspaceId, teamId, {
      enabled: true,
      durationWeeks: 1,
      startDay: weekdayOf(addDays(todayIn("UTC"), -1)),
      timeZone: "UTC",
    });
    const [current, next] = await cyclesOf(teamId);
    if (!current || !next) throw new Error("no cycles");
    return { teamId, team, current, next };
  };

  /**
   * A team a week into its cycles: the first one (renamed "Polish") held an open, a started and
   * a completed issue, and the scheduler has run once.
   */
  const aTeamAWeekIn = async () => {
    const { teamId, current, next } = await aTeamRunningCycles();
    const { owner, workspaceId } = world;
    const open = await world.anIssue(teamId, { cycleId: current.id });
    const started = await world.anIssue(teamId, { cycleId: current.id });
    await updateIssue(owner.as, workspaceId, started.id, {
      stateId: await stateOf(teamId, "started"),
    });
    const done = await world.anIssue(teamId, { cycleId: current.id });
    await updateIssue(owner.as, workspaceId, done.id, {
      stateId: await stateOf(teamId, "completed"),
    });
    await updateCycle(owner.as, workspaceId, current.id, { name: "Polish" });
    const later = new Date(Date.now() + 7 * DAY);
    const firstPass = await advanceCycles(db, later, { teamIds: [teamId] });
    return { teamId, current, next, open, started, done, later, firstPass };
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Cycles");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("turning cycles on", () => {
    it("refuses a guest who isn't on the team", async () => {
      const teamId = await aFreshTeam();
      await expect(
        updateCycleSettings(guest.as, world.workspaceId, teamId, { enabled: true }),
      ).rejects.toMatchObject({ code: "not_found" });
    });

    it("plans the running cycle and two upcoming ones", async () => {
      const { teamId, team } = await aTeamRunningCycles();
      expect(team).toMatchObject({
        cyclesEnabled: true,
        cycleDurationWeeks: 1,
        cycleUpcomingCount: 2,
      });
      expect((await cyclesOf(teamId)).map((c) => c.number)).toEqual([1, 2, 3]);
    });

    it("runs the first cycle over today, and starts the next when it ends", async () => {
      const { current, next } = await aTeamRunningCycles();
      const today = todayIn("UTC");
      expect(current.startsOn <= today && current.endsOn > today).toBe(true);
      expect(next.startsOn).toBe(current.endsOn);
    });

    it("syncs the team change and each new cycle", async () => {
      const teamId = await aFreshTeam();
      const before = await world.syncHead();
      await updateCycleSettings(world.owner.as, world.workspaceId, teamId, {
        enabled: true,
        timeZone: "UTC",
      });
      const synced = await world.syncedSince(before);
      expect(synced.map((a) => `${a.model}:${a.action}`)).toEqual([
        "team:U",
        "cycle:I",
        "cycle:I",
        "cycle:I",
      ]);
    });
  });

  describe("when a cycle ends", () => {
    it("completes it with its name and frozen numbers", async () => {
      const { teamId, current, firstPass } = await aTeamAWeekIn();
      expect(firstPass).toEqual({ changed: 1, failed: [] });
      const closed = (await cyclesOf(teamId)).find((c) => c.id === current.id);
      expect(closed).toMatchObject({
        name: "Polish",
        stats: { scope: 3, started: 1, completed: 1 },
      });
      expect(closed?.completedAt).not.toBeNull();
    });

    it("rolls unfinished work into the next cycle and leaves finished work behind", async () => {
      const { current, next, open, started, done } = await aTeamAWeekIn();
      expect(await cycleOf(open.id)).toBe(next.id);
      expect(await cycleOf(started.id)).toBe(next.id);
      expect(await cycleOf(done.id)).toBe(current.id);
    });

    it("tops the schedule up to two upcoming cycles", async () => {
      const { teamId } = await aTeamAWeekIn();
      expect(await openNumbers(teamId)).toEqual([2, 3, 4]);
    });

    it("records the rollover in the issue's history as done by no one", async () => {
      const { open } = await aTeamAWeekIn();
      const history = await db
        .select()
        .from(schema.issueHistory)
        .where(eq(schema.issueHistory.issueId, open.id));
      expect(
        history.some((h) => h.actorId === null && "cycleId" in ((h.changes ?? {}) as object)),
      ).toBe(true);
    });

    it("changes and syncs nothing when the scheduler runs again", async () => {
      const { teamId, later } = await aTeamAWeekIn();
      const settled = await world.syncHead();
      expect((await advanceCycles(db, later, { teamIds: [teamId] })).changed).toBe(0);
      expect(await world.syncHead()).toBe(settled);
    });
  });

  describe("planning fewer upcoming cycles", () => {
    it("removes the furthest cycle and takes its issues out", async () => {
      // Given cycles 1 (running), 2 and 3, with work planned in 3
      const { teamId } = await aTeamRunningCycles();
      const far = (await cyclesOf(teamId)).find((c) => c.number === 3);
      if (!far) throw new Error("no cycle 3");
      const planned = await world.anIssue(teamId, { cycleId: far.id });
      // When only one upcoming cycle is wanted
      await updateCycleSettings(world.owner.as, world.workspaceId, teamId, { upcomingCount: 1 });
      // Then cycle 3 is gone, and so is the issue's place in it
      expect(await openNumbers(teamId)).toEqual([1, 2]);
      expect(await cycleOf(planned.id)).toBeNull();
    });
  });

  describe("turning cycles off", () => {
    it("completes the running cycle, removes upcoming ones and keeps completed ones", async () => {
      const { teamId, later } = await aTeamAWeekIn();
      await updateCycleSettings(
        world.owner.as,
        world.workspaceId,
        teamId,
        { enabled: false },
        later,
      );
      const list = await cyclesOf(teamId);
      expect(list.map((c) => c.number)).toEqual([1, 2]);
      expect(list.every((c) => c.completedAt)).toBe(true);
    });

    it("takes open issues out of the stopped cycle", async () => {
      const { teamId, open, later } = await aTeamAWeekIn();
      await updateCycleSettings(
        world.owner.as,
        world.workspaceId,
        teamId,
        { enabled: false },
        later,
      );
      expect(await cycleOf(open.id)).toBeNull();
    });

    it("refuses to put an issue into a stopped cycle", async () => {
      const { teamId, next, later } = await aTeamAWeekIn();
      await updateCycleSettings(
        world.owner.as,
        world.workspaceId,
        teamId,
        { enabled: false },
        later,
      );
      await expect(world.anIssue(teamId, { cycleId: next.id })).rejects.toMatchObject({
        field: "cycleId",
      });
    });

    it("starts a cycle right away when turned on again the same day, never reusing numbers", async () => {
      // Given a team whose cycles 1–3 were planned and then switched off
      const teamId = await aFreshTeam();
      const { owner, workspaceId } = world;
      await updateCycleSettings(owner.as, workspaceId, teamId, {
        enabled: true,
        durationWeeks: 1,
        timeZone: "UTC",
      });
      await updateCycleSettings(owner.as, workspaceId, teamId, { enabled: false });
      // When cycles are switched on again
      await updateCycleSettings(owner.as, workspaceId, teamId, { enabled: true });
      // Then one runs today, numbered after the old ones
      const today = todayIn("UTC");
      const open = (await cyclesOf(teamId)).filter((c) => !c.completedAt);
      expect(open.some((c) => c.startsOn <= today && c.endsOn > today)).toBe(true);
      expect(Math.min(...open.map((c) => c.number))).toBeGreaterThan(3);
    });
  });

  describe("editing a cycle", () => {
    it("refuses a guest who isn't on the team", async () => {
      const { current } = await aTeamRunningCycles();
      await expect(
        updateCycle(guest.as, world.workspaceId, current.id, { name: "Nope" }),
      ).rejects.toMatchObject({ code: "not_found" });
    });
  });
});
