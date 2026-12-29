import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  changeMemberRole,
  checkUsername,
  createIssue,
  createTeam,
  createWorkspace,
  inviteMembers,
  leaveWorkspace,
  listMembers,
  loadActor,
  suspendMember,
  unsuspendMember,
  updateUsername,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("members", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  let owner = "";
  let ws = "";
  let teamId = "";

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  async function join(name: string, role: "admin" | "member" | "guest" = "member") {
    const u = await makeUser(name);
    const res = await inviteMembers(as(owner), ws, { invites: [{ email: u.email, role }] });
    await acceptInvitation(as(u.id), { token: res.tokens[0]?.token ?? "" });
    return u.id;
  }

  const issue = (over: Record<string, unknown> = {}) =>
    ({
      id: newId(),
      teamId,
      title: "Work",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 2,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
      ...over,
    }) as Parameters<typeof createIssue>[2];

  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Members", urlKey: `mem-${tag}`, logoUrl: null }))
        ?.id ?? "";
    teamId = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
  });

  afterAll(async () => {
    await pool.end();
  });

  it("a suspended member is treated as an outsider, and comes back when unsuspended", async () => {
    const admin = await join("admin", "admin");
    const bob = await join("bob");
    await suspendMember(as(admin), ws, bob);

    expect(await code(loadActor(db, ws, bob))).toBe("not_found");
    expect(await code(createIssue(as(bob), ws, issue()))).toBe("not_found");
    // Nobody can assign work to them either.
    expect(await code(createIssue(as(owner), ws, issue({ assigneeId: bob })))).toBe("validation");

    // Teammates see the status change; the member's own sessions are told to recheck access.
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(eq(schema.syncAction.workspaceId, ws))
      .orderBy(desc(schema.syncAction.syncId))
      .limit(2);
    expect(actions.map((a) => a.action).sort()).toEqual(["G", "U"]);
    expect(actions.find((a) => a.action === "U")?.data).toEqual({ status: "suspended" });

    await unsuspendMember(as(admin), ws, bob);
    expect((await loadActor(db, ws, bob)).role).toBe("member");
  });

  it("only owners touch owners, members can't manage anyone, and you can't suspend yourself", async () => {
    const admin = await join("admin2", "admin");
    const carol = await join("carol");
    expect(await code(suspendMember(as(carol), ws, admin))).toBe("forbidden");
    expect(await code(suspendMember(as(admin), ws, owner))).toBe("forbidden");
    expect(await code(changeMemberRole(as(admin), ws, carol, { role: "owner" }))).toBe("forbidden");
    expect(await code(suspendMember(as(admin), ws, admin))).toBe("validation");
    expect(await code(changeMemberRole(as(admin), ws, carol, { role: "boss" }))).toBe("validation");
    await changeMemberRole(as(admin), ws, carol, { role: "guest" });
    expect((await loadActor(db, ws, carol)).role).toBe("guest");
  });

  it("the last active owner can't be demoted, suspended or leave", async () => {
    expect(await code(changeMemberRole(as(owner), ws, owner, { role: "admin" }))).toBe("conflict");
    expect(await code(leaveWorkspace(as(owner), ws))).toBe("conflict");

    const second = await join("second", "admin");
    await changeMemberRole(as(owner), ws, second, { role: "owner" });
    // With a second owner, the first may leave; then the second is the last one.
    await leaveWorkspace(as(owner), ws);
    expect(await code(suspendMember(as(second), ws, second))).toBe("validation");
    expect(await code(changeMemberRole(as(second), ws, second, { role: "member" }))).toBe(
      "conflict",
    );
    await unsuspendMember(as(second), ws, owner);
    const [row] = await db
      .select({ status: schema.member.status })
      .from(schema.member)
      .where(and(eq(schema.member.workspaceId, ws), eq(schema.member.principalId, owner)));
    expect(row?.status).toBe("active");
  });

  it("leaving suspends your own membership; the list shows status to admins only", async () => {
    const dan = await join("dan");
    await leaveWorkspace(as(dan), ws);
    expect(await code(loadActor(db, ws, dan))).toBe("not_found");

    const list = await listMembers(as(owner), ws);
    expect(list.find((m) => m.principalId === dan)).toMatchObject({ status: "suspended" });
    const eve = await join("eve");
    expect(await code(listMembers(as(eve), ws))).toBe("forbidden");
  });

  it("usernames: validated, unique, and synced to every workspace", async () => {
    const a = await join("una");
    const b = await join("ben");
    const handle = `una.${tag}`.slice(0, 32);
    await updateUsername(as(a), { username: handle.toUpperCase() });
    expect(await checkUsername(as(a), handle)).toEqual({ username: handle, available: true });
    expect(await checkUsername(as(b), handle)).toEqual({ username: handle, available: false });
    expect(await code(updateUsername(as(b), { username: handle }))).toBe("conflict");
    expect(await code(updateUsername(as(b), { username: "x" }))).toBe("validation");
    const [last] = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), eq(schema.syncAction.modelId, a)))
      .orderBy(desc(schema.syncAction.syncId))
      .limit(1);
    expect(last?.data).toEqual({ username: handle });
  });
});
