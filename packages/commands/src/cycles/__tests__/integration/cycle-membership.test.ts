import { createDb, runMigrations, schema } from "@clyra/db";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateCycleSettings, updateIssue } from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Cycles: which issues are in a cycle", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let keys = 0;

  const cyclesOf = (teamId: string) =>
    db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(asc(schema.cycle.number));
  const cycleOf = async (issueId: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, issueId)))[0]?.cycleId;
  const stateOf = async (teamId: string, type: string, name?: string) => {
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId));
    const s = states.find((x) => x.type === type && (!name || x.name === name));
    if (!s) throw new Error(`no ${type} state`);
    return s.id;
  };
  const moveTo = async (issueId: string, teamId: string, type: string, name?: string) =>
    updateIssue(world.owner.as, world.workspaceId, issueId, {
      stateId: await stateOf(teamId, type, name),
    });

  /** A team with one-week cycles on; `autoAddStarted` puts work in when it starts. */
  const aTeamWithCycles = async (autoAddStarted = false) => {
    keys += 1;
    const teamId = (await world.aTeam(`Team ${keys}`, `CM${keys}`)).id;
    await updateCycleSettings(world.owner.as, world.workspaceId, teamId, {
      enabled: true,
      durationWeeks: 1,
      autoAddStarted,
      timeZone: "UTC",
    });
    const [current] = await cyclesOf(teamId);
    if (!current) throw new Error("no cycle");
    return { teamId, current };
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Cycle work");
  });
  afterAll(() => pool.end());

  it("refuses to put an issue into another team's cycle", async () => {
    const { current } = await aTeamWithCycles();
    keys += 1;
    const other = (await world.aTeam(`Other ${keys}`, `CM${keys}`)).id;
    await expect(world.anIssue(other, { cycleId: current.id })).rejects.toMatchObject({
      code: "validation",
      field: "cycleId",
    });
  });

  it("leaves started work out of the cycle unless the team asks for it", async () => {
    const { teamId } = await aTeamWithCycles(false);
    const loose = await world.anIssue(teamId);
    await moveTo(loose.id, teamId, "started");
    expect(await cycleOf(loose.id)).toBeNull();
  });

  it("puts an issue into the running cycle when it starts, if the team asks for it", async () => {
    const { teamId, current } = await aTeamWithCycles(false);
    await updateCycleSettings(world.owner.as, world.workspaceId, teamId, { autoAddStarted: true });
    const auto = await world.anIssue(teamId);
    await moveTo(auto.id, teamId, "started");
    expect(await cycleOf(auto.id)).toBe(current.id);
  });

  it("takes an issue out of its cycle when it moves to another team", async () => {
    const { teamId, current } = await aTeamWithCycles();
    keys += 1;
    const other = (await world.aTeam(`Other ${keys}`, `CM${keys}`)).id;
    const mover = await world.anIssue(teamId, { cycleId: current.id });
    await updateIssue(world.owner.as, world.workspaceId, mover.id, { teamId: other });
    expect(await cycleOf(mover.id)).toBeNull();
  });

  it("puts a sub-issue of the same team into its parent's cycle", async () => {
    const { teamId, current } = await aTeamWithCycles(true);
    const planned = await world.anIssue(teamId, { cycleId: current.id });
    const piece = await world.anIssue(teamId, { parentId: planned.id });
    expect(piece.cycleId).toBe(current.id);
  });

  it("keeps work taken out by hand out while it moves between started statuses", async () => {
    // Given started work that joined the cycle and was then taken out by hand
    const { teamId, current } = await aTeamWithCycles(true);
    const picked = await world.anIssue(teamId);
    await moveTo(picked.id, teamId, "started", "In Progress");
    expect(await cycleOf(picked.id)).toBe(current.id);
    await updateIssue(world.owner.as, world.workspaceId, picked.id, { cycleId: null });
    // When it moves from In Progress to In Review
    await moveTo(picked.id, teamId, "started", "In Review");
    // Then it stays out
    expect(await cycleOf(picked.id)).toBeNull();
  });

  it("puts work reopened after its cycle closed into the running cycle", async () => {
    // Given an issue finished in the first cycle, which has since closed
    const { teamId, current } = await aTeamWithCycles(true);
    const reopened = await world.anIssue(teamId, { cycleId: current.id });
    await moveTo(reopened.id, teamId, "completed");
    await db
      .update(schema.cycle)
      .set({ completedAt: new Date() })
      .where(eq(schema.cycle.id, current.id));
    // When it is reopened
    await moveTo(reopened.id, teamId, "unstarted");
    // Then it joins cycle 2
    const next = (await cyclesOf(teamId)).find((c) => c.number === 2);
    expect(await cycleOf(reopened.id)).toBe(next?.id);
  });
});
