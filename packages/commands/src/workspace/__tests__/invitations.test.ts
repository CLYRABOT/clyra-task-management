import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createTeam,
  createWorkspace,
  getInvitationByToken,
  inviteMembers,
  pendingInvitationsFor,
  revokeInvitation,
  updateProfile,
} from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";

// Integration test against Postgres (pnpm db:up locally, a service container in CI).
describe.skipIf(!url)("invitations", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let ownerId = "";
  let workspaceId = "";
  let engId = "";

  async function makeUser(name: string, opts: { verified?: boolean } = {}) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email, emailVerified: opts.verified ?? false });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  async function invite(email: string, role: "admin" | "member" | "guest" = "member") {
    const res = await inviteMembers({ db, principalId: ownerId }, workspaceId, {
      invites: [{ email, role }],
    });
    return res.tokens[0]?.token ?? "";
  }

  beforeAll(async () => {
    await runMigrations(url);
    ownerId = (await makeUser("owner", { verified: true })).id;
    const ws = await createWorkspace(
      { db, principalId: ownerId },
      { name: "Invites", urlKey: `inv-${tag}`, logoUrl: null },
    );
    workspaceId = ws?.id ?? "";
    const eng = await createTeam({ db, principalId: ownerId }, workspaceId, {
      name: "Engineering",
      key: "ENG",
    });
    engId = eng?.id ?? "";
  });

  it("an invitation can name teams: a guest joins only those, foreign teams are refused", async () => {
    const g = await makeUser("guestwithteam");
    const res = await inviteMembers({ db, principalId: ownerId }, workspaceId, {
      invites: [{ email: g.email, role: "guest" }],
      teamIds: [engId],
    });
    await acceptInvitation({ db, principalId: g.id }, { token: res.tokens[0]?.token ?? "" });
    const teams = await db
      .select({ teamId: schema.teamMember.teamId })
      .from(schema.teamMember)
      .where(eq(schema.teamMember.principalId, g.id));
    expect(teams).toEqual([{ teamId: engId }]);

    await expect(
      inviteMembers({ db, principalId: ownerId }, workspaceId, {
        invites: [{ email: `x.${tag}@example.com`, role: "member" }],
        teamIds: [newId()],
      }),
    ).rejects.toMatchObject({ code: "validation", field: "teamIds" });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("accepting by token joins the workspace and its public teams, and verifies the email", async () => {
    const u = await makeUser("ada");
    const token = await invite(u.email);

    const preview = await getInvitationByToken(db, token);
    expect(preview).toMatchObject({ email: u.email, status: "pending", inviterName: "owner" });

    const res = await acceptInvitation({ db, principalId: u.id }, { token });
    expect(res.joined).toBe(true);

    const members = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.principalId, u.id));
    expect(members).toHaveLength(1);
    const teams = await db
      .select()
      .from(schema.teamMember)
      .where(eq(schema.teamMember.principalId, u.id));
    expect(teams).toHaveLength(1);
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, u.id));
    expect(row?.emailVerified).toBe(true);
    expect((await getInvitationByToken(db, token))?.status).toBe("accepted");

    // Idempotent: using the link again is harmless.
    expect((await acceptInvitation({ db, principalId: u.id }, { token })).joined).toBe(false);
  });

  it("refuses a different account", async () => {
    const intended = await makeUser("hopper");
    const other = await makeUser("mallory", { verified: true });
    const token = await invite(intended.email);
    await expect(acceptInvitation({ db, principalId: other.id }, { token })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("by id requires a verified email", async () => {
    const u = await makeUser("linus");
    await invite(u.email);
    const [pending] = await pendingInvitationsFor(db, u.email);
    expect(pending).toBeDefined();
    await expect(
      acceptInvitation({ db, principalId: u.id }, { invitationId: pending?.id ?? "" }),
    ).rejects.toMatchObject({ code: "forbidden", field: "email_unverified" });

    await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, u.id));
    const res = await acceptInvitation(
      { db, principalId: u.id },
      { invitationId: pending?.id ?? "" },
    );
    expect(res.joined).toBe(true);
  });

  it("guests don't join teams automatically", async () => {
    const u = await makeUser("guest");
    const token = await invite(u.email, "guest");
    await acceptInvitation({ db, principalId: u.id }, { token });
    const teams = await db
      .select()
      .from(schema.teamMember)
      .where(eq(schema.teamMember.principalId, u.id));
    expect(teams).toHaveLength(0);
  });

  it("revoked and expired invitations can't be used", async () => {
    const a = await makeUser("revoked");
    const tokenA = await invite(a.email);
    const [inv] = await pendingInvitationsFor(db, a.email);
    await revokeInvitation({ db, principalId: ownerId }, workspaceId, inv?.id ?? "");
    await expect(
      acceptInvitation({ db, principalId: a.id }, { token: tokenA }),
    ).rejects.toMatchObject({ code: "conflict" });

    const b = await makeUser("expired");
    const tokenB = await invite(b.email);
    await db
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.invitation.email, b.email));
    expect((await getInvitationByToken(db, tokenB))?.status).toBe("expired");
    await expect(
      acceptInvitation({ db, principalId: b.id }, { token: tokenB }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("only owners and admins can invite", async () => {
    const m = await makeUser("member");
    await acceptInvitation({ db, principalId: m.id }, { token: await invite(m.email) });
    await expect(
      inviteMembers({ db, principalId: m.id }, workspaceId, {
        invites: [{ email: `x.${tag}@example.com`, role: "member" }],
      }),
    ).rejects.toBeInstanceOf(CommandError);
  });

  it("rejects malformed and unknown tokens", async () => {
    expect(await getInvitationByToken(db, "short")).toBeNull();
    expect(await getInvitationByToken(db, "a".repeat(32))).toBeNull();
  });

  it("a profile change reaches teammates through the workspace sync stream", async () => {
    const u = await makeUser("profile");
    await acceptInvitation({ db, principalId: u.id }, { token: await invite(u.email) });
    await updateProfile(
      { db, principalId: u.id },
      { firstName: "Grace", lastName: "Hopper", image: null, productUpdates: false },
    );
    const [action] = await db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.workspaceId, workspaceId), eq(schema.syncAction.modelId, u.id)),
      )
      .orderBy(desc(schema.syncAction.syncId))
      .limit(1);
    expect(action).toMatchObject({
      model: "user",
      action: "U",
      syncGroups: [`ws:${workspaceId}`],
      data: { id: u.id, name: "Grace Hopper", displayName: "Grace", role: "member" },
    });
  });
});
