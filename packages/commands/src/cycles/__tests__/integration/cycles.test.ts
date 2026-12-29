import { createDb, runMigrations, schema } from "@clyra/db";
import { addDays, type CreateIssueInput, newId, todayIn, weekdayOf } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  advanceCycles,
  createIssue,
  createTeam,
  createWorkspace,
  updateCycle,
  updateCycleSettings,
  updateIssue,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const DAY = 86_400_000;

describe.skipIf(!url)("cycles", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let ops = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const issue = (over: Partial<CreateIssueInput> = {}) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId: eng,
      title: "Work",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
      ...over,
    });
  const cycles = (teamId: string) =>
    db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(asc(schema.cycle.number));
  const stateOf = async (teamId: string, type: string, name?: string) => {
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId));
    const s = states.find((s) => s.type === type && (!name || s.name === name));
    if (!s) throw new Error(`no ${type} state`);
    return s.id;
  };
  const cycleOf = async (issueId: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, issueId)))[0]?.cycleId;
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Cycles", urlKey: `cyc-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    ops = (await createTeam(as(owner), ws, { name: "Operations", key: "OPS" })).id;
    await db.insert(schema.member).values({
      id: newId(),
      workspaceId: ws,
      principalId: guest,
      role: "guest",
    });
  });
  afterAll(() => pool.end());

  it("runs a schedule: enable, put work in, roll over, reshape and stop", async () => {
    await expect(updateCycleSettings(as(guest), ws, eng, { enabled: true })).rejects.toMatchObject({
      code: "not_found",
    });

    const before = await head();
    const team = await updateCycleSettings(as(owner), ws, eng, {
      enabled: true,
      durationWeeks: 1,
      // Cycles started yesterday, whatever today is. One that starts on the day cycles are
      // switched off is removed, not completed, so a fixed weekday fails once a week.
      startDay: weekdayOf(addDays(todayIn("UTC"), -1)),
      timeZone: "UTC",
    });
    expect(team).toMatchObject({
      cyclesEnabled: true,
      cycleDurationWeeks: 1,
      cycleUpcomingCount: 2,
    });
    let list = await cycles(eng);
    const today = todayIn("UTC");
    expect(list.map((c) => c.number)).toEqual([1, 2, 3]);
    const [current, next] = list;
    if (!current || !next) throw new Error("no cycles");
    expect(current.startsOn <= today && current.endsOn > today).toBe(true);
    expect(next.startsOn).toBe(current.endsOn);
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, before)));
    expect(actions.map((a) => `${a.model}:${a.action}`)).toEqual([
      "team:U",
      "cycle:I",
      "cycle:I",
      "cycle:I",
    ]);

    // Work goes in by hand, by reaching "started" (once the team asks for it), and never into
    // another team's cycle.
    const open = await issue({ cycleId: current.id });
    const done = await issue({ cycleId: current.id });
    await updateIssue(as(owner), ws, done.id, { stateId: await stateOf(eng, "completed") });
    await expect(issue({ teamId: ops, cycleId: current.id })).rejects.toMatchObject({
      code: "validation",
      field: "cycleId",
    });
    const loose = await issue();
    await updateIssue(as(owner), ws, loose.id, { stateId: await stateOf(eng, "started") });
    expect(await cycleOf(loose.id)).toBeNull();
    await updateCycleSettings(as(owner), ws, eng, { autoAddStarted: true });
    const auto = await issue();
    await updateIssue(as(owner), ws, auto.id, { stateId: await stateOf(eng, "started") });
    expect(await cycleOf(auto.id)).toBe(current.id);

    // Moving team leaves the cycle.
    const mover = await issue({ cycleId: current.id });
    await updateIssue(as(owner), ws, mover.id, { teamId: ops });
    expect(await cycleOf(mover.id)).toBeNull();

    await updateCycle(as(owner), ws, current.id, { name: "Polish" });

    // A week later: the cycle completes with frozen numbers, unfinished work rolls forward, and
    // the schedule tops up. A second pass changes nothing.
    const later = new Date(Date.now() + 7 * DAY);
    expect(await advanceCycles(db, later, { teamIds: [eng] })).toEqual({ changed: 1, failed: [] });
    list = await cycles(eng);
    const closed = list.find((c) => c.id === current.id);
    expect(closed).toMatchObject({ name: "Polish", stats: { scope: 3, started: 1, completed: 1 } });
    expect(closed?.completedAt).not.toBeNull();
    expect(await cycleOf(open.id)).toBe(next.id);
    expect(await cycleOf(auto.id)).toBe(next.id);
    expect(await cycleOf(done.id)).toBe(current.id);
    expect(list.filter((c) => !c.completedAt).map((c) => c.number)).toEqual([2, 3, 4]);
    const history = await db
      .select()
      .from(schema.issueHistory)
      .where(eq(schema.issueHistory.issueId, open.id));
    expect(
      history.some((h) => h.actorId === null && "cycleId" in ((h.changes ?? {}) as object)),
    ).toBe(true);
    const settled = await head();
    expect((await advanceCycles(db, later, { teamIds: [eng] })).changed).toBe(0);
    expect(await head()).toBe(settled);

    // Fewer upcoming cycles: the furthest goes, and its issues leave it.
    const far = list.find((c) => c.number === 4);
    if (!far) throw new Error("no cycle 4");
    const planned = await issue({ cycleId: far.id });
    await updateCycleSettings(as(owner), ws, eng, { upcomingCount: 1 }, later);
    list = await cycles(eng);
    expect(list.filter((c) => !c.completedAt).map((c) => c.number)).toEqual([2, 3]);
    expect(await cycleOf(planned.id)).toBeNull();

    // Off: the running cycle completes, upcoming ones go, completed ones stay.
    await updateCycleSettings(as(owner), ws, eng, { enabled: false }, later);
    list = await cycles(eng);
    expect(list.map((c) => c.number)).toEqual([1, 2]);
    expect(list.every((c) => c.completedAt)).toBe(true);
    expect(await cycleOf(open.id)).toBeNull();
    await expect(issue({ cycleId: next.id })).rejects.toMatchObject({ field: "cycleId" });
  });

  it("keeps manual choices, rescues reopened work, restarts cleanly and never reuses numbers", async () => {
    const des = (await createTeam(as(owner), ws, { name: "Design", key: "DES" })).id;
    const team = (over: Partial<CreateIssueInput> = {}) => issue({ teamId: des, ...over });
    await updateCycleSettings(as(owner), ws, des, {
      enabled: true,
      durationWeeks: 1,
      autoAddStarted: true,
      timeZone: "UTC",
    });
    const [first] = await cycles(des);
    if (!first) throw new Error("no cycle");
    await expect(updateCycle(as(guest), ws, first.id, { name: "Nope" })).rejects.toMatchObject({
      code: "not_found",
    });

    // A sub-issue in the same team joins its parent's cycle.
    const planned = await team({ cycleId: first.id });
    const piece = await team({ parentId: planned.id });
    expect(piece.cycleId).toBe(first.id);

    // Taken out by hand while started: In Progress → In Review doesn't put it back.
    const picked = await team();
    await updateIssue(as(owner), ws, picked.id, {
      stateId: await stateOf(des, "started", "In Progress"),
    });
    expect(await cycleOf(picked.id)).toBe(first.id);
    await updateIssue(as(owner), ws, picked.id, { cycleId: null });
    await updateIssue(as(owner), ws, picked.id, {
      stateId: await stateOf(des, "started", "In Review"),
    });
    expect(await cycleOf(picked.id)).toBeNull();

    // Done in the first cycle, reopened after it closed: it joins the running cycle.
    const reopened = await team({ cycleId: first.id });
    await updateIssue(as(owner), ws, reopened.id, { stateId: await stateOf(des, "completed") });
    await db
      .update(schema.cycle)
      .set({ completedAt: new Date() })
      .where(eq(schema.cycle.id, first.id));
    await updateIssue(as(owner), ws, reopened.id, { stateId: await stateOf(des, "unstarted") });
    const next = (await cycles(des)).find((c) => c.number === 2);
    expect(await cycleOf(reopened.id)).toBe(next?.id);

    // Off and on again on the same day: a cycle runs right away, with new numbers.
    await updateCycleSettings(as(owner), ws, des, { enabled: false });
    await updateCycleSettings(as(owner), ws, des, { enabled: true });
    const today = todayIn("UTC");
    const open = (await cycles(des)).filter((c) => !c.completedAt);
    expect(open.some((c) => c.startsOn <= today && c.endsOn > today)).toBe(true);
    expect(Math.min(...open.map((c) => c.number))).toBeGreaterThan(3);
  });
  it("moves status with explicit cycle changes: Backlog in, Backlog out when the team wants it", async () => {
    const qa = (await createTeam(as(owner), ws, { name: "Quality", key: "QA" })).id;
    await updateCycleSettings(as(owner), ws, qa, { enabled: true, timeZone: "UTC" });
    const [current] = await cycles(qa);
    if (!current) throw new Error("no cycle");
    const backlog = await stateOf(qa, "backlog");
    const todo = await stateOf(qa, "unstarted");
    const started = await stateOf(qa, "started");
    const stateNow = async (id: string) =>
      (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0]?.stateId;

    // Into a cycle: a backlog issue becomes unstarted; started work keeps its status.
    const a = await issue({ teamId: qa, stateId: backlog });
    await updateIssue(as(owner), ws, a.id, { cycleId: current.id });
    expect(await stateNow(a.id)).toBe(todo);
    const b = await issue({ teamId: qa, stateId: started });
    await updateIssue(as(owner), ws, b.id, { cycleId: current.id });
    expect(await stateNow(b.id)).toBe(started);

    // Out of a cycle: the status stays unless the team turned the rule on.
    await updateIssue(as(owner), ws, a.id, { cycleId: null });
    expect(await stateNow(a.id)).toBe(todo);
    const team = await updateCycleSettings(as(owner), ws, qa, { removeToBacklog: true });
    expect(team.cycleRemoveToBacklog).toBe(true);
    await updateIssue(as(owner), ws, a.id, { cycleId: current.id });
    await updateIssue(as(owner), ws, a.id, { cycleId: null });
    expect(await stateNow(a.id)).toBe(backlog);
    await updateIssue(as(owner), ws, b.id, { cycleId: null });
    expect(await stateNow(b.id)).toBe(started);

    // An explicit status wins over the rule.
    await updateIssue(as(owner), ws, a.id, { cycleId: current.id, stateId: backlog });
    expect(await stateNow(a.id)).toBe(backlog);
  });
});
