import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  convertToSubTeam,
  createIssue,
  createLabel,
  createTeam,
  createWorkspace,
  planSubTeamConversion,
  setIssueLabels,
  updateCycleSettings,
  updateIssue,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("converting a team into a sub-team (T23)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const err = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? `${e.code}: ${e.message}` : String(e)),
    );
  let owner = "";
  let mate = "";
  let ws = "";

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com`, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const newIssue = (teamId: string) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId,
      title: "Work",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
  const issueRow = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    ws =
      (await createWorkspace(as(owner), { name: "Convert", urlKey: `cv-${tag}`, logoUrl: null }))
        ?.id ?? "";
    mate = await makeUser("mate");
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: mate, role: "member" });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("plans, refuses without choices, then applies members, statuses, labels and cycles", async () => {
    const plat = (await createTeam(as(owner), ws, { name: "Platform", key: "PLT" })).id;
    const infra = (await createTeam(as(owner), ws, { name: "Infra", key: "INF" })).id;
    await addTeamMember(as(owner), ws, infra, { principalId: mate });
    const mkLabel = (teamId: string, name: string) =>
      createLabel(as(owner), ws, { id: newId(), teamId, name, color: "#123456" });
    const theirBug = await mkLabel(plat, "Bug");
    const myBug = await mkLabel(infra, "bug");
    const myOps = await mkLabel(plat, "Ops");
    const myOps2 = await mkLabel(infra, "Ops");
    const issue = await newIssue(infra);
    await setIssueLabels(as(owner), ws, issue.id, { labelIds: [myBug.id] });

    // Infra runs cycles with the issue in its current one; Platform runs its own.
    await updateCycleSettings(as(owner), ws, infra, { enabled: true, timeZone: "UTC" });
    await updateCycleSettings(as(owner), ws, plat, { enabled: true, timeZone: "UTC" });
    const [mine] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, infra))
      .orderBy(schema.cycle.number);
    if (!mine) throw new Error("no cycle");
    await updateIssue(as(owner), ws, issue.id, { cycleId: mine.id });

    const plan = await planSubTeamConversion(as(owner), ws, infra, plat);
    expect(plan.blockers).toEqual([]);
    expect(plan.missingMembers.map((m) => m.principalId)).toEqual([mate]);
    expect(plan.labels.map((l) => l.id).sort()).toEqual([myBug.id, myOps2.id].sort());
    expect(plan.cycles?.open.length).toBeGreaterThan(0);
    expect(plan.cycles?.target).not.toBeNull();
    // The dry run changed nothing.
    expect(
      (await db.select().from(schema.team).where(eq(schema.team.id, infra)))[0]?.parentId,
    ).toBeNull();

    expect(
      await err(convertToSubTeam(as(owner), ws, infra, { parentId: plat, inheritStates: true })),
    ).toMatch(/conflict: 1 member/);

    const done = await convertToSubTeam(as(owner), ws, infra, {
      parentId: plat,
      inheritStates: true,
      labels: { [myBug.id]: "merge", [myOps2.id]: "rename" },
      addMembers: true,
    });
    expect(done).toMatchObject({ membersAdded: 1, labelsMerged: 1 });
    expect(done.team).toMatchObject({ parentId: plat, inheritStates: true, cyclesEnabled: false });

    const after = await issueRow(issue.id);
    const state = (
      await db
        .select()
        .from(schema.workflowState)
        .where(eq(schema.workflowState.id, after?.stateId ?? ""))
    )[0];
    expect(state?.teamId).toBe(plat);
    expect(after?.cycleId).toBe(plan.cycles?.target?.id);
    const labels = await db
      .select({ labelId: schema.issueLabel.labelId })
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, issue.id));
    expect(labels.map((l) => l.labelId)).toEqual([theirBug.id]);
    expect(
      (await db.select().from(schema.label).where(eq(schema.label.id, myOps2.id)))[0]?.name,
    ).toBe("Ops (INF)");
    expect(myOps.id).toBeTruthy();
    const onParent = await db
      .select()
      .from(schema.teamMember)
      .where(and(eq(schema.teamMember.teamId, plat), eq(schema.teamMember.principalId, mate)));
    expect(onParent).toHaveLength(1);
    const stillOpen = await db
      .select()
      .from(schema.cycle)
      .where(and(eq(schema.cycle.teamId, infra), isNull(schema.cycle.completedAt)));
    expect(stillOpen).toHaveLength(0);

    // Converting again is blocked: it's already there.
    const again = await planSubTeamConversion(as(owner), ws, infra, plat);
    expect(again.blockers[0]).toMatch(/already under Platform/);
  });
});
