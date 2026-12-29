import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createTeam,
  createWorkspace,
  deleteTeam,
  inviteMembers,
  joinTeam,
  revokeInvitation,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

/** Audit gaps and a deleted-team join found in the module 1 security review. */
describe.skipIf(!url)("audit trail and team joins", () => {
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

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }
  const entries = (type: string) =>
    db
      .select()
      .from(schema.auditEntry)
      .where(and(eq(schema.auditEntry.workspaceId, ws), eq(schema.auditEntry.type, type)));

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Audit", urlKey: `at-${tag}`, logoUrl: null }))
        ?.id ?? "";
    await createTeam(as(owner), ws, { name: "Eng", key: "ENG" });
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

  it("records who created a team", async () => {
    const team = await createTeam(as(member), ws, { name: "Design", key: "DES", private: true });
    const [entry] = (await entries("team.created")).filter(
      (e) => (e.metadata as { teamId?: string }).teamId === team?.id,
    );
    expect(entry?.actorId).toBe(member);
    expect(entry?.metadata).toMatchObject({ key: "DES", private: true, parentId: null });
  });

  it("records a revoked invitation, and only owners and admins may revoke", async () => {
    const email = `invitee.${tag}@example.com`;
    await inviteMembers(as(owner), ws, { invites: [{ email, role: "member" }] });
    const [inv] = await db
      .select({ id: schema.invitation.id })
      .from(schema.invitation)
      .where(and(eq(schema.invitation.workspaceId, ws), eq(schema.invitation.email, email)));
    const id = inv?.id ?? "";

    expect(await code(revokeInvitation(as(member), ws, id))).toBe("forbidden");
    expect(await entries("member.invitation_revoked")).toHaveLength(0);

    await revokeInvitation(as(owner), ws, id);
    const [entry] = await entries("member.invitation_revoked");
    expect(entry?.actorId).toBe(owner);
    expect(entry?.metadata).toMatchObject({ invitationId: id, email });

    // A second revoke finds nothing pending and adds no entry.
    expect(await code(revokeInvitation(as(owner), ws, id))).toBe("not_found");
    expect(await entries("member.invitation_revoked")).toHaveLength(1);
  });

  it("doesn't let anyone join a deleted team, even an open one", async () => {
    const ops = (await createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))?.id ?? "";
    await deleteTeam(as(owner), ws, ops, { confirmKey: "OPS" });
    expect(await code(joinTeam(as(member), ws, ops))).toBe("not_found");
    const rows = await db
      .select()
      .from(schema.teamMember)
      .where(and(eq(schema.teamMember.teamId, ops), eq(schema.teamMember.principalId, member)));
    expect(rows).toHaveLength(0);
  });
});
