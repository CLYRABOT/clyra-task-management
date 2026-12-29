import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createApiKey,
  createTeam,
  createWorkspace,
  inviteMembers,
  listApiKeys,
  listAuditEntries,
  loadActor,
  requireRole,
  resolveApiKey,
  revokeApiKey,
  suspendMember,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("personal API keys", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  let owner = "";
  let member = "";
  let ws = "";
  let other = "";
  let eng = "";
  let ops = "";

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Keys", urlKey: `key-${tag}`, logoUrl: null }))
        ?.id ?? "";
    other =
      (await createWorkspace(as(owner), { name: "Other", urlKey: `oth-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    ops = (await createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))?.id ?? "";
    const u = await makeUser("member");
    member = u.id;
    const res = await inviteMembers(as(owner), ws, {
      invites: [{ email: u.email, role: "member" }],
    });
    await acceptInvitation(as(member), { token: res.tokens[0]?.token ?? "" });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("shows the secret once, stores only a hash, and resolves it", async () => {
    const { key, secret } = await createApiKey(as(owner), ws, { label: "CI", scope: "write" });
    expect(secret.startsWith("clyra_")).toBe(true);
    expect(secret.startsWith(key.prefix)).toBe(true);
    const [row] = await db.select().from(schema.apiKey).where(eq(schema.apiKey.id, key.id));
    expect(row?.tokenHash).not.toContain(secret);
    expect(JSON.stringify(await listApiKeys(as(owner), ws))).not.toContain(secret);

    const resolved = await resolveApiKey(db, secret);
    expect(resolved).toMatchObject({ principalId: owner, grant: { workspaceId: ws } });
    expect(await resolveApiKey(db, `${secret}x`)).toBeNull();
    const [used] = await db.select().from(schema.apiKey).where(eq(schema.apiKey.id, key.id));
    expect(used?.lastUsedAt).not.toBeNull();

    const entries = (await listAuditEntries(as(owner), ws, { types: ["api_key.created"] })).entries;
    expect(entries[0]?.metadata).toMatchObject({ keyId: key.id, scope: "write" });
  });

  it("caps the role by scope and holds the key to its workspace and teams", async () => {
    const write = await createApiKey(as(owner), ws, { label: "w", scope: "write" });
    const grant = (await resolveApiKey(db, write.secret))?.grant;
    const viaKey = { db, principalId: owner, apiKey: grant };
    expect(await code(requireRole(db, ws, viaKey, ["owner", "admin"]))).toBe("forbidden");
    expect(await code(requireRole(db, other, viaKey, ["owner", "admin", "member"]))).toBe(
      "not_found",
    );

    const admin = await createApiKey(as(owner), ws, {
      label: "a",
      scope: "admin",
      teamIds: [eng],
    });
    const adminGrant = (await resolveApiKey(db, admin.secret))?.grant;
    expect(
      await code(requireRole(db, ws, { principalId: owner, apiKey: adminGrant }, ["owner"])),
    ).toBe("ok");
    const actor = await loadActor(db, ws, { principalId: owner, apiKey: adminGrant });
    expect([...actor.teamIds]).toEqual([eng]);
    expect(actor.teamIds.has(ops)).toBe(false);
  });

  it("refuses admin keys for members, unseen teams, and key-made keys", async () => {
    expect(await code(createApiKey(as(member), ws, { label: "x", scope: "admin" }))).toBe(
      "forbidden",
    );
    expect(await code(createApiKey(as(member), ws, { label: "x", teamIds: [newId()] }))).toBe(
      "validation",
    );
    const { secret } = await createApiKey(as(member), ws, { label: "m", scope: "write" });
    const grant = (await resolveApiKey(db, secret))?.grant;
    expect(
      await code(createApiKey({ db, principalId: member, apiKey: grant }, ws, { label: "y" })),
    ).toBe("forbidden");
  });

  it("stops working when revoked, expired, or the owner is suspended", async () => {
    const a = await createApiKey(as(member), ws, { label: "revoke me" });
    // Members can't revoke someone else's key; owners can.
    const mine = await createApiKey(as(owner), ws, { label: "owner's" });
    expect(await code(revokeApiKey(as(member), ws, mine.key.id))).toBe("not_found");
    await revokeApiKey(as(owner), ws, a.key.id);
    expect(await resolveApiKey(db, a.secret)).toBeNull();
    expect((await listApiKeys(as(member), ws)).map((k) => k.id)).not.toContain(a.key.id);
    expect(await code(listApiKeys(as(member), ws, { all: true }))).toBe("forbidden");
    expect((await listApiKeys(as(owner), ws, { all: true })).length).toBeGreaterThan(2);

    const b = await createApiKey(as(member), ws, { label: "expiring" });
    await db
      .update(schema.apiKey)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.apiKey.id, b.key.id));
    expect(await resolveApiKey(db, b.secret)).toBeNull();

    const c = await createApiKey(as(member), ws, { label: "suspended" });
    expect(await resolveApiKey(db, c.secret)).not.toBeNull();
    await suspendMember(as(owner), ws, member);
    expect(await resolveApiKey(db, c.secret)).toBeNull();
  });
});
