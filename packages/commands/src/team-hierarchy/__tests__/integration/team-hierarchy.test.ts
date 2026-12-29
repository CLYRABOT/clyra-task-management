import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  createIssue,
  createLabel,
  createTeam,
  createWorkspace,
  deleteTeam,
  joinTeam,
  loadActor,
  removeTeamMember,
  retireTeam,
  setTeamInheritance,
  setTeamParent,
  setTeamSubAccess,
  setTeamVisibility,
  updateCycleSettings,
  updateIssue,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("sub-teams (T20)", () => {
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
  let guest = "";
  let ws = "";

  async function makeUser(name: string, role: "member" | "guest") {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com`, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId: id, role });
    return id;
  }
  const onTeam = async (teamId: string, principalId: string) =>
    (
      await db
        .select()
        .from(schema.teamMember)
        .where(
          and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, principalId)),
        )
    ).length > 0;

  beforeAll(async () => {
    await runMigrations(url);
    owner = newId();
    await db.insert(schema.user).values({
      id: owner,
      name: "Owner",
      username: owner,
      email: `owner.${tag}@example.com`,
      emailVerified: true,
    });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    ws =
      (await createWorkspace(as(owner), { name: "Tree", urlKey: `tree-${tag}`, logoUrl: null }))
        ?.id ?? "";
    mate = await makeUser("mate", "member");
    guest = await makeUser("guest", "guest");
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates a sub-team, caps the depth and refuses loops", async () => {
    const eng = (await createTeam(as(owner), ws, { name: "Platform", key: "PLT" })).id;
    const api = (await createTeam(as(owner), ws, { name: "API", key: "API", parentId: eng })).id;
    expect((await db.select().from(schema.team).where(eq(schema.team.id, api)))[0]?.parentId).toBe(
      eng,
    );
    // Community allows one level.
    expect(
      await err(createTeam(as(owner), ws, { name: "Deep", key: "DEEP", parentId: api })),
    ).toMatch(/validation: Sub-teams can't have sub-teams/);
    expect(await err(setTeamParent(as(owner), ws, eng, { parentId: api }))).toMatch(
      /validation: A team can't sit under one of its own sub-teams/,
    );
    expect(await err(setTeamParent(as(owner), ws, eng, { parentId: eng }))).toMatch(/own parent/);

    // A parent with live sub-teams can't be deleted or retired.
    expect(await err(deleteTeam(as(owner), ws, eng, { confirmKey: "PLT" }))).toMatch(
      /conflict: Move or delete its sub-teams \(API\)/,
    );
    expect(await err(retireTeam(as(owner), ws, eng, { openIssues: "keep" }))).toMatch(
      /conflict: Move or delete its sub-teams/,
    );

    // Un-nesting and nesting again.
    const top = await setTeamParent(as(owner), ws, api, { parentId: null });
    expect(top.parentId).toBeNull();
    expect((await setTeamParent(as(owner), ws, api, { parentId: eng })).parentId).toBe(eng);
  });

  it("keeps sub-team members on the parent, except guests, and leaving cascades", async () => {
    const web = (await createTeam(as(owner), ws, { name: "Web", key: "WEB" })).id;
    const ui = (await createTeam(as(owner), ws, { name: "UI", key: "UI", parentId: web })).id;

    // A member must join the parent first; a guest may be added straight to the sub-team.
    expect(await err(addTeamMember(as(owner), ws, ui, { principalId: mate }))).toMatch(
      /conflict: Join Web first/,
    );
    await addTeamMember(as(owner), ws, ui, { principalId: guest });
    expect(await onTeam(ui, guest)).toBe(true);
    await addTeamMember(as(owner), ws, web, { principalId: mate });
    await addTeamMember(as(owner), ws, ui, { principalId: mate });
    expect(await onTeam(ui, mate)).toBe(true);

    // Leaving the parent leaves its sub-teams too.
    await removeTeamMember(as(mate), ws, web, { principalId: mate });
    expect(await onTeam(web, mate)).toBe(false);
    expect(await onTeam(ui, mate)).toBe(false);

    // Moving a team under a parent needs its members on the parent.
    const docs = (await createTeam(as(owner), ws, { name: "Docs", key: "DOC" })).id;
    await addTeamMember(as(owner), ws, docs, { principalId: mate });
    expect(await err(setTeamParent(as(owner), ws, docs, { parentId: web }))).toMatch(
      /conflict: 1 member isn't on Web/,
    );
    // Creating a sub-team under a team you're not on is refused.
    const solo = (await createTeam(as(mate), ws, { name: "Solo", key: "SOLO" })).id;
    expect(
      await err(createTeam(as(owner), ws, { name: "Nested", key: "NST", parentId: solo })),
    ).toMatch(/Join the parent team first|not_found/);
  });
  it("under a private parent: restricted sub-teams open to parent members, private ones don't", async () => {
    const sec = (await createTeam(as(owner), ws, { name: "Security", key: "SEC", private: true }))
      .id;
    const red = (await createTeam(as(owner), ws, { name: "Red team", key: "RED", parentId: sec }))
      .id;
    const sees = async (who: string, teamId: string) =>
      (await loadActor(db, ws, who)).teamIds.has(teamId);
    // Created private under a private parent, and closed by default.
    expect((await db.select().from(schema.team).where(eq(schema.team.id, red)))[0]).toMatchObject({
      private: true,
      subAccess: "private",
    });
    expect(await err(setTeamVisibility(as(owner), ws, red, { private: false }))).toMatch(
      /validation: Its parent team is private/,
    );

    const outsider = await makeUser("outsider", "member");
    await addTeamMember(as(owner), ws, sec, { principalId: mate });
    expect(await sees(mate, red)).toBe(false);
    expect(await err(joinTeam(as(mate), ws, red))).toMatch(/not_found/);

    await setTeamSubAccess(as(owner), ws, red, { subAccess: "restricted" });
    expect(await sees(mate, red)).toBe(true);
    expect(await sees(outsider, red)).toBe(false);
    expect(await sees(guest, red)).toBe(false);
    await joinTeam(as(mate), ws, red);
    expect(await onTeam(red, mate)).toBe(true);

    // Only private sub-teams have the setting; a private parent refuses public sub-teams.
    expect(await err(setTeamSubAccess(as(owner), ws, sec, { subAccess: "private" }))).toMatch(
      /Only private sub-teams/,
    );
    const pub = (await createTeam(as(owner), ws, { name: "Public", key: "PUB" })).id;
    expect(await err(setTeamParent(as(owner), ws, pub, { parentId: sec }))).toMatch(
      /Security is private, so make this team private first/,
    );
    const open = (await createTeam(as(owner), ws, { name: "Open", key: "OPN" })).id;
    await createTeam(as(owner), ws, { name: "Open child", key: "OPC", parentId: open });
    expect(await err(setTeamVisibility(as(owner), ws, open, { private: true }))).toMatch(
      /Make its sub-teams private first/,
    );
  });
  it("inherits states, follows the parent's cycles and offers the parent's labels", async () => {
    const prod = (await createTeam(as(owner), ws, { name: "Product", key: "PRD" })).id;
    const mob = (await createTeam(as(owner), ws, { name: "Mobile", key: "MOB", parentId: prod }))
      .id;
    const stateRow = async (id: string) =>
      (await db.select().from(schema.workflowState).where(eq(schema.workflowState.id, id)))[0];
    const issueRow = async (id: string) =>
      (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
    const newIssue = (teamId: string, over: Record<string, unknown> = {}) =>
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
        ...over,
      });

    const before = await newIssue(mob);
    expect((await stateRow(before.stateId))?.teamId).toBe(mob);
    await setTeamInheritance(as(owner), ws, mob, { inheritStates: true });
    // Its issues move to the parent's status of the same kind, and new ones start there.
    const moved = await issueRow(before.id);
    const target = await stateRow(moved?.stateId ?? "");
    expect(target).toMatchObject({ teamId: prod, type: "unstarted" });
    const after = await newIssue(mob);
    expect((await stateRow(after.stateId))?.teamId).toBe(prod);
    expect(await err(setTeamInheritance(as(owner), ws, prod, { inheritStates: true }))).toMatch(
      /Only sub-teams inherit/,
    );

    // Parent team labels can go on sub-team issues.
    const label = await createLabel(as(owner), ws, {
      id: newId(),
      name: "Release",
      color: "#ff0000",
      teamId: prod,
    });
    const labelled = await newIssue(mob, { labelIds: [label.id] });
    expect(labelled.id).toBeTruthy();

    // With the parent on cycles, the sub-team uses the parent's and can't run its own.
    await updateCycleSettings(as(owner), ws, prod, { enabled: true, timeZone: "UTC" });
    const [current] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, prod))
      .orderBy(schema.cycle.number);
    if (!current) throw new Error("no cycle");
    await updateIssue(as(owner), ws, after.id, { cycleId: current.id });
    expect((await issueRow(after.id))?.cycleId).toBe(current.id);
    expect(await err(updateCycleSettings(as(owner), ws, mob, { enabled: true }))).toMatch(
      /follows its parent team's cycles/,
    );

    // Un-nesting drops inheritance and brings issues back to the team's own states.
    const top = await setTeamParent(as(owner), ws, mob, { parentId: null });
    expect(top.inheritStates).toBe(false);
    expect((await stateRow((await issueRow(after.id))?.stateId ?? ""))?.teamId).toBe(mob);
  });
  it("un-nesting copies parent labels its issues use and takes issues out of parent cycles", async () => {
    const ops = (await createTeam(as(owner), ws, { name: "Ops", key: "OPX" })).id;
    const sre = (await createTeam(as(owner), ws, { name: "SRE", key: "SRE", parentId: ops })).id;
    await updateCycleSettings(as(owner), ws, ops, { enabled: true, timeZone: "UTC" });
    const [cycle] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, ops))
      .orderBy(schema.cycle.number);
    if (!cycle) throw new Error("no cycle");
    const pager = await createLabel(as(owner), ws, {
      id: newId(),
      name: "Pager",
      color: "#00ff00",
      teamId: ops,
    });
    const issue = await createIssue(as(owner), ws, {
      id: newId(),
      teamId: sre,
      title: "Rotate keys",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [pager.id],
      parentId: null,
      dueDate: null,
    });
    await updateIssue(as(owner), ws, issue.id, { cycleId: cycle.id });

    await setTeamParent(as(owner), ws, sre, { parentId: null });
    const links = await db
      .select({ label: schema.label })
      .from(schema.issueLabel)
      .innerJoin(schema.label, eq(schema.label.id, schema.issueLabel.labelId))
      .where(eq(schema.issueLabel.issueId, issue.id));
    expect(links.map((l) => [l.label.name, l.label.teamId])).toEqual([["Pager", sre]]);
    expect(
      (await db.select().from(schema.issue).where(eq(schema.issue.id, issue.id)))[0]?.cycleId,
    ).toBeNull();
    // The parent's label is untouched.
    expect(
      (await db.select().from(schema.label).where(eq(schema.label.id, pager.id)))[0]?.teamId,
    ).toBe(ops);
  });
});
