import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  changeMemberRole,
  createWorkspace,
  inviteMembers,
  listAuditEntries,
  pruneAuditEntries,
  recordAuthEvent,
  suspendMember,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("audit log", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const request = { ip: "203.0.113.7", userAgent: "Vitest" };
  const as = (principalId: string) => ({ db, principalId, request });
  let owner = "";
  let ws = "";
  let member = "";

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
      (await createWorkspace(as(owner), { name: "Audit", urlKey: `aud-${tag}`, logoUrl: null }))
        ?.id ?? "";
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

  it("records member changes with who and where", async () => {
    await changeMemberRole(as(owner), ws, member, { role: "admin" });
    await changeMemberRole(as(owner), ws, member, { role: "member" });
    const { entries } = await listAuditEntries(as(owner), ws, {});
    const types = entries.map((e) => e.type);
    expect(types).toContain("member.invited");
    expect(types).toContain("member.joined");
    const role = entries.find((e) => e.type === "member.role_changed");
    expect(role?.metadata).toMatchObject({ from: "admin", to: "member" });
    expect(role).toMatchObject({ actorId: owner, ip: "203.0.113.7", userAgent: "Vitest" });
  });

  it("writes sign-ins to every active workspace and can hide them", async () => {
    await recordAuthEvent(db, {
      userId: member,
      type: "user.login",
      request: { ...request, authMethod: "password" },
    });
    const all = await listAuditEntries(as(owner), ws, { types: ["user.login"] });
    expect(all.entries[0]).toMatchObject({ actorId: member, authMethod: "password" });
    const hidden = await listAuditEntries(as(owner), ws, { hideAuth: true });
    expect(hidden.entries.some((e) => e.type === "user.login")).toBe(false);
  });

  it("pages newest first with a cursor", async () => {
    const first = await listAuditEntries(as(owner), ws, { limit: 2 });
    expect(first.entries).toHaveLength(2);
    expect(first.nextCursor).toBe(first.entries[1]?.id);
    const next = await listAuditEntries(as(owner), ws, {
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect((next.entries[0]?.id ?? "z") < (first.entries[1]?.id ?? "")).toBe(true);
  });

  it("refuses non-owners and logs the attempt", async () => {
    expect(await code(listAuditEntries(as(member), ws, {}))).toBe("forbidden");
    const { entries } = await listAuditEntries(as(owner), ws, {
      types: ["audit_log.access_denied"],
    });
    expect(entries[0]?.actorId).toBe(member);
  });

  it("stops logging sign-ins for a suspended member", async () => {
    await suspendMember(as(owner), ws, member);
    await recordAuthEvent(db, { userId: member, type: "user.login" });
    const rows = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditEntry)
      .where(eq(schema.auditEntry.actorId, member));
    const before = rows[0]?.n ?? 0;
    await recordAuthEvent(db, { userId: member, type: "user.login" });
    const after = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditEntry)
      .where(eq(schema.auditEntry.actorId, member));
    expect(after[0]?.n).toBe(before);
  });

  it("prunes entries past the retention window", async () => {
    await db
      .update(schema.auditEntry)
      .set({ createdAt: new Date(Date.now() - 100 * 86_400_000) })
      .where(eq(schema.auditEntry.workspaceId, ws));
    expect(await pruneAuditEntries(db, { days: 90 })).toBeGreaterThan(0);
    expect((await listAuditEntries(as(owner), ws, {})).entries).toHaveLength(0);
  });
});
