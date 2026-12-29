import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createIssue,
  createTeam,
  createWorkspace,
  deleteTeam,
  inviteMembers,
  listWorkspaceTeams,
  loadActor,
  purgeDeletedTeams,
  restoreTeam,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("deleting and restoring a team (T10)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );
  let owner = "";
  let member = "";
  let ws = "";
  let eng = "";

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Del", urlKey: `td-${tag}`, logoUrl: null }))?.id ??
      "";
    eng = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    const m = await makeUser("member");
    const res = await inviteMembers(as(owner), ws, {
      invites: [{ email: m.email, role: "member" }],
    });
    await acceptInvitation(as(m.id), { token: res.tokens[0]?.token ?? "" });
    member = m.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it("keeps the workspace's last team", async () => {
    const only = (
      await db
        .select({ id: schema.team.id })
        .from(schema.team)
        .where(eq(schema.team.workspaceId, ws))
    ).map((t) => t.id);
    expect(only).toEqual([eng]);
    expect(await code(deleteTeam(as(owner), ws, eng, { confirmKey: "ENG" }))).toBe("conflict");
  });

  it("needs the key typed, and an owner or admin", async () => {
    const ops = (await createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))?.id ?? "";
    expect(await code(deleteTeam(as(owner), ws, ops, { confirmKey: "ENG" }))).toBe("validation");
    expect(await code(deleteTeam(as(member), ws, ops, { confirmKey: "OPS" }))).toBe("forbidden");
  });

  it("hides a deleted team from access, lists it as deleted, and restores it", async () => {
    const tmp = (await createTeam(as(owner), ws, { name: "Temp", key: "TMP" }))?.id ?? "";
    await createIssue(as(owner), ws, {
      id: newId(),
      teamId: tmp,
      title: "Inside",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    expect(await code(deleteTeam(as(owner), ws, tmp, { confirmKey: "tmp" }))).toBe("ok");
    expect((await loadActor(db, ws, member)).teamIds.has(tmp)).toBe(false);
    expect((await loadActor(db, ws, owner)).teamIds.has(tmp)).toBe(false);
    const listed = (await listWorkspaceTeams(as(owner), ws)).find((t) => t.id === tmp);
    expect(listed?.deletedAt).not.toBeNull();
    // Everyone re-derives access, so the team leaves open replicas.
    const regroups = await db
      .select()
      .from(schema.syncAction)
      .where(eq(schema.syncAction.modelId, tmp));
    expect(regroups.filter((a) => a.action === "G").length).toBeGreaterThanOrEqual(2);

    expect(await code(restoreTeam(as(member), ws, tmp))).toBe("forbidden");
    const back = await restoreTeam(as(owner), ws, tmp);
    expect(back.key).toBe("TMP");
    expect((await loadActor(db, ws, member)).teamIds.has(tmp)).toBe(true);
  });

  it("refuses a restore after the window, and the prune purges the team", async () => {
    const old = (await createTeam(as(owner), ws, { name: "Old", key: "OLD" }))?.id ?? "";
    await deleteTeam(as(owner), ws, old, { confirmKey: "OLD" });
    await db
      .update(schema.team)
      .set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(schema.team.id, old));
    expect(await code(restoreTeam(as(owner), ws, old))).toBe("conflict");
    expect(await purgeDeletedTeams(db, { workspaceId: ws })).toBe(1);
    const left = await db.select().from(schema.team).where(eq(schema.team.id, old));
    expect(left).toHaveLength(0);
  });
});
