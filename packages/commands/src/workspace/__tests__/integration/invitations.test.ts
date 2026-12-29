import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createTeam,
  createWorkspace,
  declineInvitation,
  getInvitationByToken,
  inviteMembers,
  listInvitations,
  pendingInvitationsFor,
  revokeInvitation,
  searchInvitable,
  updateProfile,
} from "../../../index.ts";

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
    const [pending] = await pendingInvitationsFor(db, { ...u, emailVerified: false });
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
    const [inv] = await pendingInvitationsFor(db, { ...a, emailVerified: false });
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

  it("a link the inviter copied lets you join, but doesn't verify the address", async () => {
    const u = await makeUser("copied");
    const res = await inviteMembers(
      { db, principalId: ownerId },
      workspaceId,
      { invites: [{ email: u.email, role: "member" }] },
      { emailed: false },
    );
    const joined = await acceptInvitation(
      { db, principalId: u.id },
      { token: res.tokens[0]?.token ?? "" },
    );
    expect(joined.joined).toBe(true);
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, u.id));
    expect(row?.emailVerified).toBe(false);
  });

  it("without a verified email, joining or declining in the app needs an inviter you work with", async () => {
    const u = await makeUser("colleague");
    const me = { ...u, emailVerified: false };
    const as = { db, principalId: u.id };
    const other = await createWorkspace(
      { db, principalId: ownerId },
      { name: "Second", urlKey: `inv2-${tag}`, logoUrl: null },
    );
    const inviteToOther = () =>
      inviteMembers({ db, principalId: ownerId }, other?.id ?? "", {
        invites: [{ email: u.email, role: "member" }],
      });

    await inviteToOther();
    const [first] = await pendingInvitationsFor(db, me);
    expect(first?.canJoin).toBe(false);
    const id = first?.id ?? "";
    await expect(acceptInvitation(as, { invitationId: id })).rejects.toThrow(/link/);
    await expect(declineInvitation(as, id)).rejects.toThrow(/link/);

    // Joining a stranger's workspace doesn't vouch for the account towards the owner.
    const stranger = await makeUser("stranger");
    const trap = await createWorkspace(
      { db, principalId: stranger.id },
      { name: "Trap", urlKey: `trap-${tag}`, logoUrl: null },
    );
    const trapped = await inviteMembers(
      { db, principalId: stranger.id },
      trap?.id ?? "",
      { invites: [{ email: u.email, role: "member" }] },
      { emailed: false },
    );
    await acceptInvitation(as, { token: trapped.tokens[0]?.token ?? "" });
    expect((await pendingInvitationsFor(db, me))[0]?.canJoin).toBe(false);

    // Once they share a workspace with the owner, it does.
    const link = await inviteMembers(
      { db, principalId: ownerId },
      workspaceId,
      { invites: [{ email: u.email, role: "member" }] },
      { emailed: false },
    );
    await acceptInvitation(as, { token: link.tokens[0]?.token ?? "" });
    const [known] = await pendingInvitationsFor(db, me);
    expect(known?.canJoin).toBe(true);
    await expect(
      declineInvitation({ db, principalId: stranger.id }, known?.id ?? ""),
    ).rejects.toThrow(/not found/);
    await declineInvitation(as, known?.id ?? "");
    expect(await pendingInvitationsFor(db, me)).toEqual([]);

    await inviteToOther();
    const [again] = await pendingInvitationsFor(db, me);
    const res = await acceptInvitation(as, { invitationId: again?.id ?? "" });
    expect(res).toMatchObject({ joined: true, workspace: { id: other?.id } });
  });

  it("invites by username: only that account can answer, and its address stays hidden", async () => {
    const u = await makeUser("picked");
    const thief = await makeUser("thief", { verified: true });
    const owner = { db, principalId: ownerId };
    const handle = `picked_${tag}`;
    await db.update(schema.user).set({ username: handle }).where(eq(schema.user.id, u.id));
    const res = await inviteMembers(owner, workspaceId, {
      invites: [{ username: handle, role: "member" }],
    });
    expect(res.invited).toEqual([`@${handle}`]);
    const listed = (await listInvitations(owner, workspaceId)).find((i) => i.user?.id === u.id);
    expect(listed).toMatchObject({ email: null, user: { username: handle } });

    // Someone else holding the address (the invitee changed theirs) gets nowhere.
    await db
      .update(schema.user)
      .set({ email: `moved.${tag}@example.com` })
      .where(eq(schema.user.id, u.id));
    await db.update(schema.user).set({ email: u.email }).where(eq(schema.user.id, thief.id));
    expect(
      await pendingInvitationsFor(db, { ...thief, email: u.email, emailVerified: true }),
    ).toEqual([]);
    const id = listed?.id ?? "";
    await expect(
      acceptInvitation({ db, principalId: thief.id }, { invitationId: id }),
    ).rejects.toBeInstanceOf(CommandError);

    // The picked account joins without a verified email, and that proves nothing about it.
    const [mine] = await pendingInvitationsFor(db, {
      id: u.id,
      email: `moved.${tag}@example.com`,
      emailVerified: false,
    });
    expect(mine).toMatchObject({ id, canJoin: true });
    expect(await acceptInvitation({ db, principalId: u.id }, { invitationId: id })).toMatchObject({
      joined: true,
    });
    const [row] = await db.select().from(schema.user).where(eq(schema.user.id, u.id));
    expect(row?.emailVerified).toBe(false);

    const again = await inviteMembers(owner, workspaceId, {
      invites: [{ username: handle, role: "member" }],
    });
    expect(again).toMatchObject({ invited: [], skipped: [`@${handle}`] });
    await expect(
      inviteMembers(owner, workspaceId, { invites: [{ username: "nobody-xyz", role: "member" }] }),
    ).rejects.toThrow(/@nobody-xyz/);
  });

  it("searches people by username or name, for admins only and without addresses", async () => {
    const u = await makeUser("findable");
    const handle = `zed_${tag}`;
    await db
      .update(schema.user)
      .set({ username: handle, name: `Grace Hopper${tag}`, profileCompletedAt: new Date() })
      .where(eq(schema.user.id, u.id));
    const owner = { db, principalId: ownerId };
    const byHandle = await searchInvitable(owner, workspaceId, `@${handle.slice(0, -1)}`);
    expect(byHandle).toEqual([
      { id: u.id, name: `Grace Hopper${tag}`, username: handle, image: null, status: null },
    ]);
    expect(await searchInvitable(owner, workspaceId, `hopper${tag}`)).toHaveLength(1);
    expect(await searchInvitable(owner, workspaceId, "z")).toEqual([]);
    // Wildcards are text: "_" only matches itself.
    expect(await searchInvitable(owner, workspaceId, `___${tag}`)).toEqual([]);

    // An invitation to the address doesn't give away that it belongs to this account.
    await invite(u.email);
    expect((await searchInvitable(owner, workspaceId, handle))[0]?.status).toBeNull();
    await inviteMembers(owner, workspaceId, { invites: [{ username: handle, role: "member" }] });
    expect((await searchInvitable(owner, workspaceId, handle))[0]?.status).toBe("invited");
    const [inv] = await pendingInvitationsFor(db, { ...u, emailVerified: false });
    await acceptInvitation({ db, principalId: u.id }, { invitationId: inv?.id ?? "" });
    expect((await searchInvitable(owner, workspaceId, handle))[0]?.status).toBe("member");

    await expect(searchInvitable({ db, principalId: u.id }, workspaceId, "gr")).rejects.toThrow(
      /permission/,
    );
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
