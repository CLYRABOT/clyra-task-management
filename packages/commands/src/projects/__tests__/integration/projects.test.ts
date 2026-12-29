import { createDb, runMigrations, schema } from "@clyra/db";
import { type CreateIssueInput, type CreateProjectInput, newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  createIssue,
  createMilestone,
  createProject,
  createProjectDependency,
  createProjectLabel,
  createProjectUpdate,
  createProjectUpdateReaction,
  createTeam,
  createWorkspace,
  deleteMilestone,
  deleteProject,
  deleteProjectDependency,
  deleteProjectUpdate,
  deleteProjectUpdateReaction,
  richDocAccess,
  updateIssue,
  updateMilestone,
  updateProject,
  updateProjectUpdate,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

const doc = (text: string) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

describe.skipIf(!url)("projects", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let outsider = "";
  let ws = "";
  let eng = "";
  let ops = "";
  let secret = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  // Test fixture: members are normally added through invitations.
  async function addMember(principalId: string, role: "member" | "guest") {
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId, role });
  }
  let n = 0;
  const project = (over: Partial<CreateProjectInput> = {}, by = owner) =>
    createProject(as(by), ws, {
      id: newId(),
      name: `Project ${tag} ${n++}`,
      teamIds: [eng],
      ...over,
    });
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
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = (syncId: number) =>
    db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, syncId)))
      .orderBy(asc(schema.syncAction.syncId));
  const summary = async (since: number) =>
    (await actionsSince(since)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].sort().join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    outsider = await makeUser("outsider");
    ws =
      (await createWorkspace(as(owner), { name: "Plans", urlKey: `pln-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    ops = (await createTeam(as(owner), ws, { name: "Operations", key: "OPS" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(guest, "guest");
    await addTeamMember(as(owner), ws, eng, { principalId: guest });
  });
  afterAll(() => pool.end());

  it("creates a project with links, milestones, a dependency and a seeded description", async () => {
    const blocker = await project();
    const label = await createProjectLabel(as(owner), ws, {
      id: newId(),
      name: `Q${tag}`,
      color: "#22C55E",
    });
    const before = await head();
    const p = await project({
      teamIds: [ops, eng],
      leadId: member,
      memberIds: [member, owner],
      labelIds: [label.id],
      status: "started",
      targetDate: { date: "2027-11-14", resolution: "quarter" },
      description: doc("Ship the thing"),
      milestones: [
        { id: newId(), name: "Beta" },
        { id: newId(), name: "GA" },
      ],
      blockedByIds: [blocker.id],
    });
    expect(p).toMatchObject({
      teamIds: [eng, ops].sort(),
      memberIds: [member, owner].sort(),
      labelIds: [label.id],
      leadId: member,
      status: "started",
      targetDate: "2027-10-01",
      targetDateResolution: "quarter",
      description: "Ship the thing",
      creatorId: owner,
    });
    expect(p.startedAt).not.toBeNull();
    const [docRow] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `project:${p.id}:description`));
    expect(docRow?.state.byteLength).toBeGreaterThan(0);
    // The creator and lead are subscribed too (subscriptions.test.ts); this is about the rows.
    const acts = (await summary(before)).filter((a) => !a.startsWith("subscription:"));
    const both = [`team:${eng}`, `team:${ops}`].sort().join(",");
    expect(acts).toEqual([
      `project:I:${both}`,
      `project_milestone:I:${both}`,
      `project_milestone:I:${both}`,
      `project_dependency:I:${both}`,
    ]);
    // Rich doc access follows the project's teams.
    expect(await richDocAccess(db, member, { kind: "project", id: p.id })).toEqual({
      workspaceId: ws,
      canWrite: true,
    });
    expect(await richDocAccess(db, guest, { kind: "project", id: p.id })).toEqual({
      workspaceId: ws,
      canWrite: false,
    });
    expect(await richDocAccess(db, outsider, { kind: "project", id: p.id })).toBeNull();
  });

  it("checks names, teams and who may create", async () => {
    const p = await project();
    await expect(project({ name: p.name.toUpperCase() })).rejects.toMatchObject({
      code: "conflict",
      field: "name",
    });
    await expect(project({ teamIds: [] })).rejects.toMatchObject({ code: "validation" });
    // Guests read projects but don't create them.
    await expect(project({}, guest)).rejects.toMatchObject({ code: "forbidden" });
    // A private team you're not on is invisible: you can't share a project with it.
    await expect(project({ teamIds: [eng, secret] }, member)).rejects.toMatchObject({
      code: "validation",
      field: "teamIds",
    });
    await expect(project({ teamIds: [newId()] })).rejects.toMatchObject({ code: "validation" });
    await expect(project({}, outsider)).rejects.toMatchObject({ code: "not_found" });
    await expect(project({ leadId: outsider })).rejects.toMatchObject({ code: "validation" });
  });

  it("updates send only changed fields; team changes send D to old teams and I to all", async () => {
    const p = await project({ milestones: [{ id: newId(), name: "M1" }] });
    let before = await head();
    const up = await updateProject(as(member), ws, p.id, { priority: 2, status: "completed" });
    expect(up.completedAt).not.toBeNull();
    const [u] = await actionsSince(before);
    expect(u?.action).toBe("U");
    expect(Object.keys(u?.data ?? {}).sort()).toEqual(
      ["completedAt", "priority", "startedAt", "status", "updatedAt"].sort(),
    );

    before = await head();
    await updateProject(as(owner), ws, p.id, { teamIds: [ops] });
    expect(await summary(before)).toEqual([
      `project:D:team:${eng}`,
      `project:I:team:${ops}`,
      `project_milestone:I:team:${ops}`,
    ]);
    // Guests can't edit; status timestamps clear when reopened.
    await addTeamMember(as(owner), ws, ops, { principalId: guest });
    await expect(updateProject(as(guest), ws, p.id, { name: "Guest" })).rejects.toMatchObject({
      code: "forbidden",
    });
    const reopened = await updateProject(as(owner), ws, p.id, { status: "planned" });
    expect(reopened.completedAt).toBeNull();
    await expect(
      updateProject(as(owner), ws, p.id, {
        startDate: { date: "2028-03-01", resolution: "day" },
        targetDate: { date: "2027-01-01", resolution: "year" },
      }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("issues join projects shared with their team; milestones belong to the project", async () => {
    const p = await project({ teamIds: [eng], milestones: [{ id: newId(), name: "Beta" }] });
    const other = await project({ teamIds: [eng] });
    const opsOnly = await project({ teamIds: [ops] });
    const [beta] = await db
      .select()
      .from(schema.projectMilestone)
      .where(eq(schema.projectMilestone.projectId, p.id));
    const i = await issue({ projectId: p.id, milestoneId: beta?.id });
    expect(i).toMatchObject({ projectId: p.id, milestoneId: beta?.id });
    await expect(issue({ projectId: opsOnly.id })).rejects.toMatchObject({ field: "projectId" });
    await expect(issue({ projectId: other.id, milestoneId: beta?.id })).rejects.toMatchObject({
      field: "milestoneId",
    });
    await expect(issue({ milestoneId: beta?.id })).rejects.toMatchObject({ field: "milestoneId" });
    // Another project clears the milestone.
    const moved = await updateIssue(as(owner), ws, i.id, { projectId: other.id });
    expect(moved).toMatchObject({ projectId: other.id, milestoneId: null });
    // Moving to a team the project isn't shared with leaves the project.
    const away = await updateIssue(as(owner), ws, i.id, { teamId: ops });
    expect(away.projectId).toBeNull();

    // A team with issues in the project can't be removed from it.
    const j = await issue({ projectId: p.id });
    await expect(updateProject(as(owner), ws, p.id, { teamIds: [ops] })).rejects.toMatchObject({
      code: "conflict",
    });
    await updateIssue(as(owner), ws, j.id, { projectId: null });
    await updateProject(as(owner), ws, p.id, { teamIds: [ops] });
  });

  it("milestones: create, rename, delete detaches their issues", async () => {
    const p = await project();
    const m = await createMilestone(as(member), ws, {
      id: newId(),
      projectId: p.id,
      name: "Alpha",
    });
    const m2 = await createMilestone(as(member), ws, {
      id: newId(),
      projectId: p.id,
      name: "Beta",
    });
    expect(m2.sortOrder).toBeGreaterThan(m.sortOrder);
    const renamed = await updateMilestone(as(member), ws, m.id, {
      name: "Alpha 1",
      targetDate: { date: "2027-05-17", resolution: "month" },
    });
    expect(renamed).toMatchObject({ name: "Alpha 1", targetDate: "2027-05-01" });
    await expect(
      createMilestone(as(guest), ws, { id: newId(), projectId: p.id, name: "G" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      createMilestone(as(member), ws, { id: m.id, projectId: p.id, name: "Again" }),
    ).rejects.toMatchObject({ code: "conflict" });
    const i = await issue({ projectId: p.id, milestoneId: m.id });
    const before = await head();
    await deleteMilestone(as(member), ws, m.id);
    const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, i.id));
    expect(row).toMatchObject({ projectId: p.id, milestoneId: null });
    expect((await actionsSince(before)).map((a) => `${a.model}:${a.action}`)).toEqual([
      "issue:U",
      "project_milestone:D",
    ]);
  });

  it("dependencies refuse loops and self links", async () => {
    const a = await project();
    const b = await project();
    const c = await project();
    await createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: a.id,
      blockedById: b.id,
    });
    await createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: b.id,
      blockedById: c.id,
    });
    await expect(
      createProjectDependency(as(owner), ws, { id: newId(), projectId: c.id, blockedById: a.id }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      createProjectDependency(as(owner), ws, { id: newId(), projectId: a.id, blockedById: a.id }),
    ).rejects.toMatchObject({ code: "validation" });
    const dup = createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: a.id,
      blockedById: b.id,
    });
    await expect(dup).rejects.toMatchObject({ code: "conflict" });
    const d = await createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: a.id,
      blockedById: c.id,
    });
    await expect(deleteProjectDependency(as(outsider), ws, d.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await deleteProjectDependency(as(member), ws, d.id);
  });

  it("deleting a project is soft: clients drop it, its issues keep the link, new issues can't join", async () => {
    const blocker = await project();
    const p = await project({
      milestones: [{ id: newId(), name: "M" }],
      blockedByIds: [blocker.id],
    });
    const i = await issue({ projectId: p.id });
    const before = await head();
    await deleteProject(as(member), ws, p.id);
    expect((await actionsSince(before)).map((a) => `${a.model}:${a.action}`)).toEqual([
      "project_dependency:D",
      "project_milestone:D",
      "project:D",
    ]);
    const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, i.id));
    expect(row?.projectId).toBe(p.id);
    // Dependencies are removed, so they can't return in a bootstrap or block loop checks.
    const deps = await db
      .select()
      .from(schema.projectDependency)
      .where(eq(schema.projectDependency.projectId, p.id));
    expect(deps).toEqual([]);
    await createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: blocker.id,
      blockedById: (await project()).id,
    });
    await expect(issue({ projectId: p.id })).rejects.toMatchObject({ field: "projectId" });
    // The issue can still be edited and cleared; its link stays for a restore.
    await updateIssue(as(owner), ws, i.id, { title: "Renamed", milestoneId: null });
    await updateIssue(as(owner), ws, i.id, { projectId: null });
    await expect(updateProject(as(owner), ws, p.id, { name: "Back" })).rejects.toMatchObject({
      code: "not_found",
    });
    // The name is free again.
    await project({ name: p.name });
  });

  it("project updates: editors post, authors edit, admins delete; reactions follow", async () => {
    const p = await project({ teamIds: [eng] });
    const post = (by: string, over: Record<string, unknown> = {}) =>
      createProjectUpdate(as(by), ws, {
        id: newId(),
        projectId: p.id,
        health: "on_track",
        body: doc("All good"),
        ...over,
      });
    let before = await head();
    const u = await post(member);
    expect(u).toMatchObject({ health: "on_track", userId: member, editedAt: null });
    expect(await summary(before)).toEqual([`project_update:I:team:${eng}`]);
    await expect(post(guest)).rejects.toMatchObject({ code: "forbidden" });
    await expect(post(outsider)).rejects.toMatchObject({ code: "not_found" });
    await expect(post(member, { body: { type: "doc", content: [] } })).rejects.toMatchObject({
      field: "body",
    });

    const edited = await updateProjectUpdate(as(member), ws, u.id, { health: "at_risk" });
    expect(edited).toMatchObject({ health: "at_risk" });
    expect(edited.editedAt).not.toBeNull();
    await expect(
      updateProjectUpdate(as(owner), ws, u.id, { health: "off_track" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(post(member, { id: u.id })).rejects.toMatchObject({ code: "conflict" });

    // Guests can react; one reaction per person per emoji.
    const r = await createProjectUpdateReaction(as(guest), ws, {
      id: newId(),
      updateId: u.id,
      emoji: "🎉",
    });
    await expect(
      createProjectUpdateReaction(as(guest), ws, { id: newId(), updateId: u.id, emoji: "🎉" }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(deleteProjectUpdateReaction(as(member), ws, r.id)).rejects.toMatchObject({
      code: "not_found",
    });

    // A team that gains the project gets its updates and their reactions.
    before = await head();
    await updateProject(as(owner), ws, p.id, { teamIds: [eng, ops] });
    const both = [`team:${eng}`, `team:${ops}`].sort().join(",");
    expect(await summary(before)).toEqual([
      `project:I:${both}`,
      `project_update:I:${both}`,
      `project_update_reaction:I:${both}`,
    ]);

    await expect(deleteProjectUpdate(as(guest), ws, u.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    before = await head();
    await deleteProjectUpdate(as(owner), ws, u.id);
    expect((await actionsSince(before)).map((a) => `${a.model}:${a.action}`)).toEqual([
      "project_update_reaction:D",
      "project_update:D",
    ]);
    const left = await db
      .select()
      .from(schema.projectUpdateReaction)
      .where(eq(schema.projectUpdateReaction.updateId, u.id));
    expect(left).toEqual([]);
  });

  it("records project history for property, milestone and dependency changes", async () => {
    const other = await project();
    const p = await project();
    await updateProject(as(owner), ws, p.id, {
      priority: 1,
      leadId: member,
      targetDate: { date: "2027-06-01", resolution: "month" },
    });
    // Saving the same values again adds nothing.
    await updateProject(as(owner), ws, p.id, { priority: 1 });
    const m = await createMilestone(as(owner), ws, { id: newId(), projectId: p.id, name: "A" });
    await updateMilestone(as(owner), ws, m.id, { sortOrder: 5 });
    await updateMilestone(as(owner), ws, m.id, { name: "B" });
    await deleteMilestone(as(owner), ws, m.id);
    const d = await createProjectDependency(as(owner), ws, {
      id: newId(),
      projectId: p.id,
      blockedById: other.id,
    });
    await deleteProjectDependency(as(owner), ws, d.id);
    const rows = await db
      .select()
      .from(schema.projectHistory)
      .where(eq(schema.projectHistory.projectId, p.id))
      .orderBy(asc(schema.projectHistory.createdAt), asc(schema.projectHistory.id));
    expect(rows.map((r) => r.kind)).toEqual([
      "created",
      "updated",
      "milestone_created",
      "milestone_updated",
      "milestone_deleted",
      "dependency_added",
      "dependency_removed",
    ]);
    expect(rows[1]?.changes).toEqual({
      priority: { from: 0, to: 1 },
      leadId: { from: null, to: member },
      targetDate: { from: null, to: { date: "2027-06-01", resolution: "month" } },
    });
    expect(rows[3]?.changes).toMatchObject({ name: { from: "A", to: "B" } });
    // Creating with blockers records both sides too.
    const blocked = await project({ blockedByIds: [other.id] });
    const blockedRows = await db
      .select()
      .from(schema.projectHistory)
      .where(eq(schema.projectHistory.projectId, blocked.id));
    expect(blockedRows.map((r) => r.changes)).toContainEqual({
      blockedById: { from: null, to: other.id },
    });
    const otherRows = await db
      .select()
      .from(schema.projectHistory)
      .where(eq(schema.projectHistory.projectId, other.id));
    expect(otherRows.map((r) => r.changes)).toContainEqual({
      blockingId: { from: null, to: p.id },
    });
    expect(otherRows.map((r) => r.changes)).toContainEqual({
      blockingId: { from: null, to: blocked.id },
    });
  });
});
