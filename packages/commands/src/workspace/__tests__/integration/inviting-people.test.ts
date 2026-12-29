import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  inviteMembers,
  listInvitations,
  pendingInvitationsFor,
  searchInvitable,
} from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace: inviting people", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let handles = 0;

  /** Someone with a chosen @username who hasn't verified their email address. */
  async function aPersonCalled(name: string) {
    const p = await world.anOutsider(name);
    const username = `${name.toLowerCase()}_${world.tag}${++handles}`;
    await db
      .update(schema.user)
      .set({ username, emailVerified: false })
      .where(eq(schema.user.id, p.id));
    return { ...p, username };
  }
  const inviteByUsername = (username: string) =>
    inviteMembers(world.owner.as, world.workspaceId, { invites: [{ username, role: "member" }] });
  const inviteByEmail = (email: string) =>
    inviteMembers(world.owner.as, world.workspaceId, { invites: [{ email, role: "member" }] });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Inviting");
    await world.aTeam("Engineering", "ENG");
  });
  afterAll(() => pool.end());

  it("refuses invitations from members", async () => {
    const member = await world.aPerson("Member");
    await expect(
      inviteMembers(member.as, world.workspaceId, {
        invites: [{ email: `x.${world.tag}@example.com`, role: "member" }],
      }),
    ).rejects.toBeInstanceOf(CommandError);
  });

  it("refuses teams from another workspace", async () => {
    await expect(
      inviteMembers(world.owner.as, world.workspaceId, {
        invites: [{ email: `x.${world.tag}@example.com`, role: "member" }],
        teamIds: [newId()],
      }),
    ).rejects.toMatchObject({ code: "validation", field: "teamIds" });
  });

  describe("by username", () => {
    it("invites the account under its @handle", async () => {
      const p = await aPersonCalled("Picked");
      const res = await inviteByUsername(p.username);
      expect(res.invited).toEqual([`@${p.username}`]);
    });

    it("lists the invitation by account, keeping its email address hidden", async () => {
      const p = await aPersonCalled("Picked");
      await inviteByUsername(p.username);
      const listed = (await listInvitations(world.owner.as, world.workspaceId)).find(
        (i) => i.user?.id === p.id,
      );
      expect(listed).toMatchObject({ email: null, user: { username: p.username } });
    });

    it("refuses an unknown username, naming it", async () => {
      await expect(inviteByUsername("nobody-xyz")).rejects.toThrow(/@nobody-xyz/);
    });

    it("skips someone who is already a member", async () => {
      const p = await aPersonCalled("Joined");
      await inviteByUsername(p.username);
      const [inv] = await pendingInvitationsFor(db, { ...p, emailVerified: false });
      await acceptInvitation(p.as, { invitationId: inv?.id ?? "" });
      expect(await inviteByUsername(p.username)).toMatchObject({
        invited: [],
        skipped: [`@${p.username}`],
      });
    });

    describe("when the invitee's old address now belongs to someone else", () => {
      let picked: Awaited<ReturnType<typeof aPersonCalled>>;
      let thief: Person;
      let invitationId = "";
      const movedEmail = () => `moved.${picked.email}`;

      beforeAll(async () => {
        // Given Picked was invited by username, then changed their address, and Thief took the old one
        picked = await aPersonCalled("Picked");
        thief = await world.anOutsider("Thief");
        await inviteByUsername(picked.username);
        invitationId =
          (await listInvitations(world.owner.as, world.workspaceId)).find(
            (i) => i.user?.id === picked.id,
          )?.id ?? "";
        await db
          .update(schema.user)
          .set({ email: movedEmail() })
          .where(eq(schema.user.id, picked.id));
        await db
          .update(schema.user)
          .set({ email: picked.email })
          .where(eq(schema.user.id, thief.id));
      });

      it("shows nothing to the address's new holder", async () => {
        const pending = await pendingInvitationsFor(db, {
          ...thief,
          email: picked.email,
          emailVerified: true,
        });
        expect(pending).toEqual([]);
      });

      it("refuses the address's new holder accepting it", async () => {
        await expect(acceptInvitation(thief.as, { invitationId })).rejects.toBeInstanceOf(
          CommandError,
        );
      });

      it("lets the picked account answer it, even without a verified email", async () => {
        const [mine] = await pendingInvitationsFor(db, {
          id: picked.id,
          email: movedEmail(),
          emailVerified: false,
        });
        expect(mine).toMatchObject({ id: invitationId, canJoin: true });
      });

      it("joins the picked account without counting its email as verified", async () => {
        expect(await acceptInvitation(picked.as, { invitationId })).toMatchObject({
          joined: true,
        });
        const [row] = await db.select().from(schema.user).where(eq(schema.user.id, picked.id));
        expect(row?.emailVerified).toBe(false);
      });
    });
  });

  describe("searching for people to invite", () => {
    let grace: Awaited<ReturnType<typeof aPersonCalled>>;
    const search = (q: string) => searchInvitable(world.owner.as, world.workspaceId, q);
    const statusOfGrace = async () => (await search(grace.username))[0]?.status;

    beforeAll(async () => {
      grace = await aPersonCalled("Zed");
      await db
        .update(schema.user)
        .set({ name: `Grace Hopper${world.tag}`, profileCompletedAt: new Date() })
        .where(eq(schema.user.id, grace.id));
    });

    it("finds people by the start of their @username, without their address", async () => {
      expect(await search(`@${grace.username.slice(0, -1)}`)).toEqual([
        {
          id: grace.id,
          name: `Grace Hopper${world.tag}`,
          username: grace.username,
          image: null,
          status: null,
        },
      ]);
    });

    it("finds people by name", async () => {
      expect(await search(`hopper${world.tag}`)).toHaveLength(1);
    });

    it("finds nothing for a single letter", async () => {
      expect(await search("z")).toEqual([]);
    });

    it("treats wildcards as text: _ matches only itself", async () => {
      expect(await search(`___${world.tag}`)).toEqual([]);
    });

    it("refuses members", async () => {
      const member = await world.aPerson("Member");
      await expect(searchInvitable(member.as, world.workspaceId, "gr")).rejects.toThrow(
        /permission/,
      );
    });

    describe("an invitation's status", () => {
      it("doesn't show an invitation to their address, which would tie it to the account", async () => {
        await inviteByEmail(grace.email);
        expect(await statusOfGrace()).toBeNull();
      });

      it("shows an invitation by username as invited", async () => {
        await inviteByUsername(grace.username);
        expect(await statusOfGrace()).toBe("invited");
      });

      it("shows someone who joined as a member", async () => {
        const [inv] = await pendingInvitationsFor(db, { ...grace, emailVerified: false });
        await acceptInvitation(grace.as, { invitationId: inv?.id ?? "" });
        expect(await statusOfGrace()).toBe("member");
      });
    });
  });
});
