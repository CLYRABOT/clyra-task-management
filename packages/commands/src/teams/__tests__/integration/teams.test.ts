import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  addTeamMember,
  CommandError,
  createIssue,
  createProject,
  createTeam,
  createWorkspace,
  findIssueByIdentifier,
  inviteMembers,
  joinTeam,
  listAuditEntries,
  listWorkspaceTeams,
  removeTeamMember,
  setTeamMemberRole,
  setTeamVisibility,
  updateProject,
  updateTeam,
  updateWorkspaceFeatures,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("team owners and access settings (T1, T2)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );
  let owner = "";
  let ws = "";
  let team = "";
  const people: Record<"ada" | "bob" | "guest", string> = { ada: "", bob: "", guest: "" };

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  const roleOf = async (principalId: string) =>
    (
      await db
        .select({ role: schema.teamMember.role })
        .from(schema.teamMember)
        .where(
          and(eq(schema.teamMember.teamId, team), eq(schema.teamMember.principalId, principalId)),
        )
    )[0]?.role;

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Teams", urlKey: `tm-${tag}`, logoUrl: null }))
        ?.id ?? "";
    team = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    for (const [name, role] of [
      ["ada", "member"],
      ["bob", "member"],
      ["guest", "guest"],
    ] as const) {
      const u = await makeUser(name);
      const res = await inviteMembers(as(owner), ws, { invites: [{ email: u.email, role }] });
      await acceptInvitation(as(u.id), { token: res.tokens[0]?.token ?? "" });
      people[name] = u.id;
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it("the creator owns a new team; members who join are plain members", async () => {
    expect(await roleOf(owner)).toBe("owner");
    expect(await roleOf(people.ada)).toBe("member");
  });

  it("plain members change workflow but not identity or roles", async () => {
    expect(await code(updateTeam(as(people.ada), ws, team, { autoCloseParent: true }))).toBe("ok");
    expect(await code(updateTeam(as(people.ada), ws, team, { name: "Renamed" }))).toBe("forbidden");
    expect(
      await code(
        setTeamMemberRole(as(people.ada), ws, team, { principalId: people.bob, role: "owner" }),
      ),
    ).toBe("forbidden");
  });

  it("settings set to owners take workflow and members away from plain members", async () => {
    await updateTeam(as(owner), ws, team, { settingsManage: "owners", memberManage: "owners" });
    expect(await code(updateTeam(as(people.ada), ws, team, { autoCloseParent: false }))).toBe(
      "forbidden",
    );
    expect(
      await code(removeTeamMember(as(people.ada), ws, team, { principalId: people.bob })),
    ).toBe("forbidden");
    await updateTeam(as(owner), ws, team, { settingsManage: "members", memberManage: "members" });
  });

  it("a team keeps at least one owner; guests can't own one", async () => {
    expect(
      await code(setTeamMemberRole(as(owner), ws, team, { principalId: owner, role: "member" })),
    ).toBe("conflict");
    expect(await code(removeTeamMember(as(owner), ws, team, { principalId: owner }))).toBe(
      "conflict",
    );
    await addTeamMember(as(owner), ws, team, { principalId: people.guest });
    expect(
      await code(
        setTeamMemberRole(as(owner), ws, team, { principalId: people.guest, role: "owner" }),
      ),
    ).toBe("validation");

    await setTeamMemberRole(as(owner), ws, team, { principalId: people.ada, role: "owner" });
    expect(await roleOf(people.ada)).toBe("owner");
    // With a second owner, the first may step down.
    await setTeamMemberRole(as(people.ada), ws, team, { principalId: owner, role: "member" });
    expect(await roleOf(owner)).toBe("member");
  });

  it("a private team can't be opened to self-joining", async () => {
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, team));
    expect(await code(updateTeam(as(people.ada), ws, team, { joinPolicy: "open" }))).toBe(
      "validation",
    );
    await db.update(schema.team).set({ private: false }).where(eq(schema.team.id, team));
  });

  it("changing the key renames issues, keeps old identifiers working and reserves the old key", async () => {
    const issue = await createIssue(as(owner), ws, {
      id: newId(),
      teamId: team,
      title: "Renamed later",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    expect(await code(updateTeam(as(people.bob), ws, team, { key: "PLAT" }))).toBe("forbidden");
    const renamed = await updateTeam(as(people.ada), ws, team, { key: "PLAT" });
    expect(renamed).toMatchObject({ key: "PLAT", previousKeys: ["ENG"] });
    expect((await findIssueByIdentifier(as(owner), ws, `PLAT-${issue.number}`)).id).toBe(issue.id);
    expect((await findIssueByIdentifier(as(owner), ws, `ENG-${issue.number}`)).id).toBe(issue.id);
    expect(await code(createTeam(as(owner), ws, { name: "Squatter", key: "ENG" }))).toBe(
      "conflict",
    );
    // The team may take its old key back.
    expect(await updateTeam(as(people.ada), ws, team, { key: "ENG" })).toMatchObject({
      key: "ENG",
      previousKeys: ["PLAT"],
    });
  });

  it("members join open public teams themselves; invite-only and private teams refuse them", async () => {
    const open = (await createTeam(as(owner), ws, { name: "Design", key: "DES" }))?.id ?? "";
    const isMember = async (principalId: string) =>
      (
        await db
          .select({ id: schema.teamMember.id })
          .from(schema.teamMember)
          .where(
            and(eq(schema.teamMember.teamId, open), eq(schema.teamMember.principalId, principalId)),
          )
      ).length > 0;
    expect(await code(joinTeam(as(people.bob), ws, open))).toBe("ok");
    expect(await isMember(people.bob)).toBe(true);
    // Joining twice is harmless; guests never join on their own.
    expect(await code(joinTeam(as(people.bob), ws, open))).toBe("ok");
    expect(await code(joinTeam(as(people.guest), ws, open))).toBe("not_found");

    await updateTeam(as(owner), ws, open, { joinPolicy: "invite" });
    expect(await code(joinTeam(as(people.ada), ws, open))).toBe("forbidden");
    // Visibility gets its own command in T7; set it directly here.
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, open));
    expect(await code(joinTeam(as(people.ada), ws, open))).toBe("not_found");

    // Leaving: anyone may leave, but the last owner can't.
    expect(
      await code(removeTeamMember(as(people.bob), ws, open, { principalId: people.bob })),
    ).toBe("ok");
    expect(await code(removeTeamMember(as(owner), ws, open, { principalId: owner }))).toBe(
      "conflict",
    );
  });

  it("admins can limit team creation to themselves", async () => {
    expect(
      await code(updateWorkspaceFeatures(as(people.ada), ws, { teamCreation: "admins" })),
    ).toBe("forbidden");
    await updateWorkspaceFeatures(as(owner), ws, { teamCreation: "admins" });
    expect(await code(createTeam(as(people.ada), ws, { name: "Ada's", key: "ADA" }))).toBe(
      "forbidden",
    );
    expect(await code(createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))).toBe("ok");
    await updateWorkspaceFeatures(as(owner), ws, { teamCreation: "members" });
    expect(await code(createTeam(as(people.ada), ws, { name: "Ada's", key: "ADA" }))).toBe("ok");
    expect(await code(createTeam(as(people.guest), ws, { name: "Guest's", key: "GST" }))).toBe(
      "forbidden",
    );
  });

  it("admins list every team, private ones too, and adding themselves is audited", async () => {
    const secret = (await createTeam(as(people.ada), ws, { name: "Secret", key: "SEC" }))?.id ?? "";
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    expect(await code(listWorkspaceTeams(as(people.ada), ws))).toBe("forbidden");
    const row = (await listWorkspaceTeams(as(owner), ws)).find((t) => t.id === secret);
    expect(row).toMatchObject({
      private: true,
      joined: false,
      memberCount: 1,
      ownerIds: [people.ada],
    });

    expect(await code(joinTeam(as(owner), ws, secret))).toBe("ok");
    const { entries } = await listAuditEntries(as(owner), ws, {});
    expect(entries.some((e) => e.type === "team.admin_joined")).toBe(true);
    expect((await listWorkspaceTeams(as(owner), ws)).find((t) => t.id === secret)?.joined).toBe(
      true,
    );
  });

  it("making a team private cuts non-members off, unassigns and unsubscribes them", async () => {
    const vis = (await createTeam(as(people.ada), ws, { name: "Vision", key: "VIS" }))?.id ?? "";
    const issue = await createIssue(as(people.ada), ws, {
      id: newId(),
      teamId: vis,
      title: "Bob's task",
      description: null,
      stateId: null,
      assigneeId: people.bob,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    const subs = (userId: string) =>
      db
        .select({ id: schema.subscription.id })
        .from(schema.subscription)
        .where(
          and(eq(schema.subscription.issueId, issue.id), eq(schema.subscription.userId, userId)),
        );
    expect((await subs(people.bob)).length).toBe(1);
    expect(await code(setTeamVisibility(as(people.bob), ws, vis, { private: true }))).toBe(
      "forbidden",
    );

    // The workspace owner isn't on the team; converting it makes them a team owner.
    const team = await setTeamVisibility(as(owner), ws, vis, { private: true });
    expect(team).toMatchObject({ private: true, joinPolicy: "invite" });
    const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, issue.id));
    expect(row?.assigneeId).toBeNull();
    expect((await subs(people.bob)).length).toBe(0);
    const history = await db
      .select()
      .from(schema.issueHistory)
      .where(eq(schema.issueHistory.issueId, issue.id));
    expect(history.map((h) => h.changes)).toContainEqual({
      assigneeId: { from: people.bob, to: null },
    });
    expect(await code(findIssueByIdentifier(as(people.bob), ws, `VIS-${issue.number}`))).toBe(
      "not_found",
    );
    const [mine] = await db
      .select({ role: schema.teamMember.role })
      .from(schema.teamMember)
      .where(and(eq(schema.teamMember.teamId, vis), eq(schema.teamMember.principalId, owner)));
    expect(mine?.role).toBe("owner");

    await setTeamVisibility(as(people.ada), ws, vis, { private: false });
    expect(await code(findIssueByIdentifier(as(people.bob), ws, `VIS-${issue.number}`))).toBe("ok");
  });

  it("only members of a private team can be assigned its issues", async () => {
    const priv = (await createTeam(as(people.ada), ws, { name: "Hidden", key: "HID" }))?.id ?? "";
    await setTeamVisibility(as(people.ada), ws, priv, { private: true });
    const input = (assigneeId: string) => ({
      id: newId(),
      teamId: priv,
      title: "Private work",
      description: null,
      stateId: null,
      assigneeId,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    const err = await createIssue(as(people.ada), ws, input(people.bob)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CommandError);
    expect(err).toMatchObject({ code: "forbidden", field: "assigneeId" });
    expect(await code(createIssue(as(people.ada), ws, input(people.ada)))).toBe("ok");
  });

  it("a project shared with a private team: hidden teams survive edits, and it can become private", async () => {
    const pub = (await createTeam(as(people.ada), ws, { name: "Shared", key: "SHR" }))?.id ?? "";
    const priv = (await createTeam(as(people.ada), ws, { name: "Inner", key: "INR" }))?.id ?? "";
    await setTeamVisibility(as(people.ada), ws, priv, { private: true });
    const project = await createProject(as(people.ada), ws, {
      id: newId(),
      name: "Cross-team",
      teamIds: [pub, priv],
    });
    // Bob sees only the public team; saving his team list leaves the private one in place.
    await updateProject(as(people.bob), ws, project.id, { teamIds: [pub] });
    const links = await db
      .select({ teamId: schema.projectTeam.teamId })
      .from(schema.projectTeam)
      .where(eq(schema.projectTeam.projectId, project.id));
    expect(links.map((l) => l.teamId).sort()).toEqual([pub, priv].sort());

    // Without its last public team the project is visible only to the private team's members.
    await updateProject(as(people.ada), ws, project.id, { teamIds: [priv] });
    expect(await code(updateProject(as(people.bob), ws, project.id, { name: "Peek" }))).toBe(
      "not_found",
    );
    expect(await code(updateProject(as(people.ada), ws, project.id, { name: "Still mine" }))).toBe(
      "ok",
    );
  });

  it("creates a private team, and copies statuses, labels and rules from another team", async () => {
    const priv = await createTeam(as(people.ada), ws, { name: "Quiet", key: "QUI", private: true });
    expect(priv).toMatchObject({ private: true, joinPolicy: "invite" });

    const src = (await createTeam(as(owner), ws, { name: "Source", key: "SRC" }))?.id ?? "";
    await db
      .update(schema.team)
      .set({ cyclesEnabled: true, cycleDurationWeeks: 3, autoCloseParent: true })
      .where(eq(schema.team.id, src));
    await db.insert(schema.workflowState).values({
      id: newId(),
      workspaceId: ws,
      teamId: src,
      name: "Icebox",
      type: "backlog",
      color: "#888888",
      position: 99,
    });
    const group = newId();
    await db.insert(schema.label).values([
      { id: group, workspaceId: ws, teamId: src, name: "Area", color: "#111111", isGroup: true },
      { id: newId(), workspaceId: ws, teamId: src, name: "API", color: "#222222", parentId: group },
    ]);

    const copy = await createTeam(as(people.ada), ws, {
      name: "Copy",
      key: "CPY",
      timeZone: "Asia/Tashkent",
      copyFromTeamId: src,
    });
    expect(copy).toMatchObject({
      cyclesEnabled: true,
      cycleDurationWeeks: 3,
      autoCloseParent: true,
      timeZone: "Asia/Tashkent",
    });
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, copy?.id ?? ""));
    expect(states.map((x) => x.name)).toContain("Icebox");
    const labels = await db
      .select()
      .from(schema.label)
      .where(eq(schema.label.teamId, copy?.id ?? ""));
    const area = labels.find((l) => l.name === "Area");
    expect(area?.isGroup).toBe(true);
    expect(labels.find((l) => l.name === "API")?.parentId).toBe(area?.id);
    // Members are never copied: only the creator is on the new team.
    const members = await db
      .select()
      .from(schema.teamMember)
      .where(eq(schema.teamMember.teamId, copy?.id ?? ""));
    expect(members.map((m) => m.principalId)).toEqual([people.ada]);
    // A team the creator can't see can't be copied.
    expect(
      await code(
        createTeam(as(people.bob), ws, {
          name: "Peek",
          key: "PEK",
          copyFromTeamId: priv?.id ?? "",
        }),
      ),
    ).toBe("not_found");
  });
});
