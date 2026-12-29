import { createDb, runMigrations, schema } from "@clyra/db";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateCycleSettings, updateIssue } from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Cycles: status changes when work joins or leaves a cycle", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let keys = 0;

  const stateNow = async (issueId: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, issueId)))[0]?.stateId;
  const setCycle = (issueId: string, cycleId: string | null) =>
    updateIssue(world.owner.as, world.workspaceId, issueId, { cycleId });

  /** A team with cycles on, its running cycle and its Backlog, Todo and started statuses. */
  const aTeamWithCycles = async () => {
    keys += 1;
    const teamId = (await world.aTeam(`Team ${keys}`, `CS${keys}`)).id;
    await updateCycleSettings(world.owner.as, world.workspaceId, teamId, {
      enabled: true,
      timeZone: "UTC",
    });
    const [current] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(asc(schema.cycle.number));
    if (!current) throw new Error("no cycle");
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId));
    const of = (type: string) => {
      const s = states.find((x) => x.type === type);
      if (!s) throw new Error(`no ${type} state`);
      return s.id;
    };
    return {
      teamId,
      cycleId: current.id,
      backlog: of("backlog"),
      todo: of("unstarted"),
      started: of("started"),
    };
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Cycle status");
  });
  afterAll(() => pool.end());

  it("moves a Backlog issue to Todo when it is put in a cycle", async () => {
    const t = await aTeamWithCycles();
    const issue = await world.anIssue(t.teamId, { stateId: t.backlog });
    await setCycle(issue.id, t.cycleId);
    expect(await stateNow(issue.id)).toBe(t.todo);
  });

  it("keeps the status of started work put in a cycle", async () => {
    const t = await aTeamWithCycles();
    const issue = await world.anIssue(t.teamId, { stateId: t.started });
    await setCycle(issue.id, t.cycleId);
    expect(await stateNow(issue.id)).toBe(t.started);
  });

  it("keeps the status of an issue taken out of a cycle, by default", async () => {
    const t = await aTeamWithCycles();
    const issue = await world.anIssue(t.teamId, { stateId: t.backlog });
    await setCycle(issue.id, t.cycleId);
    await setCycle(issue.id, null);
    expect(await stateNow(issue.id)).toBe(t.todo);
  });

  it("sends an unstarted issue taken out of a cycle back to Backlog, when the team wants it", async () => {
    // Given a team that turned the rule on, and a Todo issue in its cycle
    const t = await aTeamWithCycles();
    const team = await updateCycleSettings(world.owner.as, world.workspaceId, t.teamId, {
      removeToBacklog: true,
    });
    expect(team.cycleRemoveToBacklog).toBe(true);
    const issue = await world.anIssue(t.teamId, { stateId: t.backlog });
    await setCycle(issue.id, t.cycleId);
    // When it is taken out
    await setCycle(issue.id, null);
    // Then it is back in Backlog
    expect(await stateNow(issue.id)).toBe(t.backlog);
  });

  it("keeps started work started when it leaves a cycle, even with the Backlog rule on", async () => {
    const t = await aTeamWithCycles();
    await updateCycleSettings(world.owner.as, world.workspaceId, t.teamId, {
      removeToBacklog: true,
    });
    const issue = await world.anIssue(t.teamId, { stateId: t.started });
    await setCycle(issue.id, t.cycleId);
    await setCycle(issue.id, null);
    expect(await stateNow(issue.id)).toBe(t.started);
  });

  it("lets a status given in the same change win over the cycle rule", async () => {
    const t = await aTeamWithCycles();
    const issue = await world.anIssue(t.teamId, { stateId: t.backlog });
    await updateIssue(world.owner.as, world.workspaceId, issue.id, {
      cycleId: t.cycleId,
      stateId: t.backlog,
    });
    expect(await stateNow(issue.id)).toBe(t.backlog);
  });
});
