import { createDb, runMigrations, schema } from "@clyra/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  createWorkspace,
  declineInvitation,
  getInvitationByToken,
  inviteMembers,
  pendingInvitationsFor,
  revokeInvitation,
} from "../../../index.ts";
import { aWorld, type Person, type WorkspaceRole, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace: accepting an invitation", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";

  /** Someone who signed up but hasn't verified their email address yet. */
  async function anUnverifiedPerson(name: string): Promise<Person> {
    const p = await world.anOutsider(name);
    await db.update(schema.user).set({ emailVerified: false }).where(eq(schema.user.id, p.id));
    return p;
  }
  /** The owner invites `email` by email; returns the link's token. */
  async function anInvitation(email: string, role: WorkspaceRole = "member", over = {}) {
    const res = await inviteMembers(world.owner.as, world.workspaceId, {
      invites: [{ email, role }],
      ...over,
    });
    return res.tokens[0]?.token ?? "";
  }
  /** The owner invites `email` and copies the link instead of emailing it. */
  async function aCopiedLink(by: Person, workspaceId: string, email: string) {
    const res = await inviteMembers(
      by.as,
      workspaceId,
      { invites: [{ email, role: "member" }] },
      { emailed: false },
    );
    return res.tokens[0]?.token ?? "";
  }
  const unverified = (p: Person) => ({ id: p.id, email: p.email, emailVerified: false });
  const isVerified = async (p: Person) =>
    (await db.select().from(schema.user).where(eq(schema.user.id, p.id)))[0]?.emailVerified;
  const teamsOf = (p: Person) =>
    db
      .select({ teamId: schema.teamMember.teamId })
      .from(schema.teamMember)
      .where(eq(schema.teamMember.principalId, p.id));

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Invites");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    await world.aTeam("Operations", "OPS");
  });
  afterAll(() => pool.end());

  describe("by the emailed link", () => {
    let ada: Person;
    let token = "";
    let previewBefore: Awaited<ReturnType<typeof getInvitationByToken>>;
    let first: Awaited<ReturnType<typeof acceptInvitation>>;

    beforeAll(async () => {
      ada = await anUnverifiedPerson("Ada");
      token = await anInvitation(ada.email);
      previewBefore = await getInvitationByToken(db, token);
      first = await acceptInvitation(ada.as, { token });
    });

    it("previews the invitation from its token", () => {
      expect(previewBefore).toMatchObject({
        email: ada.email,
        status: "pending",
        inviterName: "Owner",
      });
    });

    it("joins the workspace", async () => {
      expect(first.joined).toBe(true);
      const members = await db
        .select()
        .from(schema.member)
        .where(eq(schema.member.principalId, ada.id));
      expect(members).toHaveLength(1);
    });

    it("joins every public team", async () => {
      expect(await teamsOf(ada)).toHaveLength(2);
    });

    it("verifies the email address, since the link reached it", async () => {
      expect(await isVerified(ada)).toBe(true);
    });

    it("marks the invitation accepted", async () => {
      expect((await getInvitationByToken(db, token))?.status).toBe("accepted");
    });

    it("treats using the link again as harmless", async () => {
      expect((await acceptInvitation(ada.as, { token })).joined).toBe(false);
    });
  });

  it("refuses an account the invitation isn't for", async () => {
    const hopper = await anUnverifiedPerson("Hopper");
    const mallory = await world.anOutsider("Mallory");
    const token = await anInvitation(hopper.email);
    await expect(acceptInvitation(mallory.as, { token })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("keeps guests off teams unless the invitation names them", async () => {
    const guest = await anUnverifiedPerson("Guest");
    await acceptInvitation(guest.as, { token: await anInvitation(guest.email, "guest") });
    expect(await teamsOf(guest)).toHaveLength(0);
  });

  it("puts a guest on exactly the teams the invitation names", async () => {
    const guest = await anUnverifiedPerson("Guest");
    const token = await anInvitation(guest.email, "guest", { teamIds: [eng] });
    await acceptInvitation(guest.as, { token });
    expect(await teamsOf(guest)).toEqual([{ teamId: eng }]);
  });

  it("refuses a revoked invitation", async () => {
    const p = await anUnverifiedPerson("Revoked");
    const token = await anInvitation(p.email);
    const [inv] = await pendingInvitationsFor(db, unverified(p));
    await revokeInvitation(world.owner.as, world.workspaceId, inv?.id ?? "");
    await expect(acceptInvitation(p.as, { token })).rejects.toMatchObject({ code: "conflict" });
  });

  describe("an expired invitation", () => {
    let p: Person;
    let token = "";
    beforeAll(async () => {
      p = await anUnverifiedPerson("Expired");
      token = await anInvitation(p.email);
      await db
        .update(schema.invitation)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.invitation.email, p.email));
    });

    it("shows as expired", async () => {
      expect((await getInvitationByToken(db, token))?.status).toBe("expired");
    });

    it("can't be used", async () => {
      await expect(acceptInvitation(p.as, { token })).rejects.toMatchObject({ code: "conflict" });
    });
  });

  it("finds nothing for a malformed token", async () => {
    expect(await getInvitationByToken(db, "short")).toBeNull();
  });

  it("finds nothing for an unknown token", async () => {
    expect(await getInvitationByToken(db, "a".repeat(32))).toBeNull();
  });

  describe("by a link the inviter copied", () => {
    it("lets the invitee join", async () => {
      const p = await anUnverifiedPerson("Copied");
      const joined = await acceptInvitation(p.as, {
        token: await aCopiedLink(world.owner, world.workspaceId, p.email),
      });
      expect(joined.joined).toBe(true);
    });

    it("doesn't verify the address, since it never went through email", async () => {
      const p = await anUnverifiedPerson("Copied");
      await acceptInvitation(p.as, {
        token: await aCopiedLink(world.owner, world.workspaceId, p.email),
      });
      expect(await isVerified(p)).toBe(false);
    });
  });

  describe("in the app, by the invitation's id", () => {
    it("refuses someone whose email isn't verified", async () => {
      const p = await anUnverifiedPerson("Linus");
      await anInvitation(p.email);
      const [pending] = await pendingInvitationsFor(db, unverified(p));
      expect(pending).toBeDefined();
      await expect(
        acceptInvitation(p.as, { invitationId: pending?.id ?? "" }),
      ).rejects.toMatchObject({ code: "forbidden", field: "email_unverified" });
    });

    it("joins once the email is verified", async () => {
      const p = await anUnverifiedPerson("Linus");
      await anInvitation(p.email);
      const [pending] = await pendingInvitationsFor(db, unverified(p));
      await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, p.id));
      const res = await acceptInvitation(p.as, { invitationId: pending?.id ?? "" });
      expect(res.joined).toBe(true);
    });
  });

  describe("without a verified email, in the app", () => {
    // The owner invites Colleague to a second workspace; the app may let them answer it only
    // once they already work with the owner somewhere.
    let colleague: Person;
    let second = "";
    let stranger: Person;
    const inviteToSecond = () =>
      inviteMembers(world.owner.as, second, {
        invites: [{ email: colleague.email, role: "member" }],
      });
    const firstPending = async () => (await pendingInvitationsFor(db, unverified(colleague)))[0];

    beforeAll(async () => {
      colleague = await anUnverifiedPerson("Colleague");
      stranger = await world.anOutsider("Stranger");
      second =
        (
          await createWorkspace(world.owner.as, {
            name: "Second",
            urlKey: `inv2-${world.tag}`,
            logoUrl: null,
          })
        )?.id ?? "";
      await inviteToSecond();
    });

    describe("from an inviter they don't work with", () => {
      it("can't be joined from the app", async () => {
        expect((await firstPending())?.canJoin).toBe(false);
      });

      it("refuses accepting it, pointing to the link", async () => {
        const id = (await firstPending())?.id ?? "";
        await expect(acceptInvitation(colleague.as, { invitationId: id })).rejects.toThrow(/link/);
      });

      it("refuses declining it, pointing to the link", async () => {
        const id = (await firstPending())?.id ?? "";
        await expect(declineInvitation(colleague.as, id)).rejects.toThrow(/link/);
      });

      it("still can't be joined after joining a stranger's workspace", async () => {
        // A stranger can't vouch for the account towards the owner
        const trap = await createWorkspace(stranger.as, {
          name: "Trap",
          urlKey: `trap-${world.tag}`,
          logoUrl: null,
        });
        await acceptInvitation(colleague.as, {
          token: await aCopiedLink(stranger, trap?.id ?? "", colleague.email),
        });
        expect((await firstPending())?.canJoin).toBe(false);
      });
    });

    describe("once they share a workspace with the inviter", () => {
      beforeAll(async () => {
        await acceptInvitation(colleague.as, {
          token: await aCopiedLink(world.owner, world.workspaceId, colleague.email),
        });
      });

      it("can be joined from the app", async () => {
        expect((await firstPending())?.canJoin).toBe(true);
      });

      it("can't be declined by someone else", async () => {
        const id = (await firstPending())?.id ?? "";
        await expect(declineInvitation(stranger.as, id)).rejects.toThrow(/not found/);
      });

      it("disappears from their pending invitations when declined", async () => {
        await declineInvitation(colleague.as, (await firstPending())?.id ?? "");
        expect(await pendingInvitationsFor(db, unverified(colleague))).toEqual([]);
      });

      it("joins the workspace when accepted", async () => {
        await inviteToSecond();
        const res = await acceptInvitation(colleague.as, {
          invitationId: (await firstPending())?.id ?? "",
        });
        expect(res).toMatchObject({ joined: true, workspace: { id: second } });
      });
    });
  });
});
