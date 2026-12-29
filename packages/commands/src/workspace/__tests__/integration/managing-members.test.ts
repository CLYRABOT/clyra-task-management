import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  changeMemberRole,
  leaveWorkspace,
  listMembers,
  loadActor,
  suspendMember,
  unsuspendMember,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace: managing members", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let admin: Person;
  let teamId = "";

  const actorOf = (who: Person) => loadActor(db, world.workspaceId, who.id);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Members");
    admin = await world.aPerson("Admin", "admin");
    teamId = (await world.aTeam()).id;
  });
  afterAll(() => pool.end());

  describe("a suspended member", () => {
    let bob: Person;
    let synced: Awaited<ReturnType<World["syncedSince"]>>;
    beforeAll(async () => {
      bob = await world.aPerson("Bob");
      const head = await world.syncHead();
      await suspendMember(admin.as, world.workspaceId, bob.id);
      synced = await world.syncedSince(head);
    });

    it("is treated as an outsider", async () => {
      expect(await outcome(actorOf(bob))).toBe("not_found");
    });

    it("can't create issues", async () => {
      expect(await outcome(world.anIssue(teamId, {}, bob))).toBe("not_found");
    });

    it("can't be assigned work", async () => {
      expect(await outcome(world.anIssue(teamId, { assigneeId: bob.id }))).toBe("validation");
    });

    it("shows teammates the new status and tells the member's sessions to recheck access", () => {
      expect(synced.map((a) => a.action).sort()).toEqual(["G", "U"]);
      expect(synced.find((a) => a.action === "U")?.data).toEqual({ status: "suspended" });
    });
  });

  it("brings a member back with their role when unsuspended", async () => {
    const back = await world.aPerson("Back");
    await suspendMember(admin.as, world.workspaceId, back.id);
    await unsuspendMember(admin.as, world.workspaceId, back.id);
    expect((await actorOf(back)).role).toBe("member");
  });

  describe("who may manage whom", () => {
    it("refuses members suspending anyone", async () => {
      const carol = await world.aPerson("Carol");
      expect(await outcome(suspendMember(carol.as, world.workspaceId, admin.id))).toBe("forbidden");
    });

    it("refuses admins suspending an owner", async () => {
      const suspend = suspendMember(admin.as, world.workspaceId, world.owner.id);
      expect(await outcome(suspend)).toBe("forbidden");
    });

    it("refuses admins making someone an owner", async () => {
      const carol = await world.aPerson("Carol");
      const promote = changeMemberRole(admin.as, world.workspaceId, carol.id, { role: "owner" });
      expect(await outcome(promote)).toBe("forbidden");
    });

    it("refuses suspending yourself", async () => {
      expect(await outcome(suspendMember(admin.as, world.workspaceId, admin.id))).toBe(
        "validation",
      );
    });

    it("refuses a role that doesn't exist", async () => {
      const carol = await world.aPerson("Carol");
      const change = changeMemberRole(admin.as, world.workspaceId, carol.id, { role: "boss" });
      expect(await outcome(change)).toBe("validation");
    });

    it("lets admins make a member a guest", async () => {
      const carol = await world.aPerson("Carol");
      await changeMemberRole(admin.as, world.workspaceId, carol.id, { role: "guest" });
      expect((await actorOf(carol)).role).toBe("guest");
    });
  });

  describe("the last active owner", () => {
    // These change who owns the workspace, so they get a workspace of their own.
    let ws: World;
    let second: Person;
    beforeAll(async () => {
      ws = await aWorld(db, "Owners");
      second = await ws.aPerson("Second", "admin");
    });

    it("can't be demoted", async () => {
      const demote = changeMemberRole(ws.owner.as, ws.workspaceId, ws.owner.id, { role: "admin" });
      expect(await outcome(demote)).toBe("conflict");
    });

    it("can't leave", async () => {
      expect(await outcome(leaveWorkspace(ws.owner.as, ws.workspaceId))).toBe("conflict");
    });

    describe("after a second owner was made and the first left", () => {
      beforeAll(async () => {
        await changeMemberRole(ws.owner.as, ws.workspaceId, second.id, { role: "owner" });
        await leaveWorkspace(ws.owner.as, ws.workspaceId);
      });

      it("makes the second owner the last one, who can't demote themselves", async () => {
        const demote = changeMemberRole(second.as, ws.workspaceId, second.id, { role: "member" });
        expect(await outcome(demote)).toBe("conflict");
      });

      it("still refuses the last owner suspending themselves", async () => {
        const suspend = suspendMember(second.as, ws.workspaceId, second.id);
        expect(await outcome(suspend)).toBe("validation");
      });

      it("lets the remaining owner bring the one who left back", async () => {
        await unsuspendMember(second.as, ws.workspaceId, ws.owner.id);
        const [row] = await db
          .select({ status: schema.member.status })
          .from(schema.member)
          .where(
            and(
              eq(schema.member.workspaceId, ws.workspaceId),
              eq(schema.member.principalId, ws.owner.id),
            ),
          );
        expect(row?.status).toBe("active");
      });
    });
  });

  describe("leaving", () => {
    let dan: Person;
    beforeAll(async () => {
      dan = await world.aPerson("Dan");
      await leaveWorkspace(dan.as, world.workspaceId);
    });

    it("suspends your own membership", async () => {
      expect(await outcome(actorOf(dan))).toBe("not_found");
    });

    it("shows admins the member as suspended in the list", async () => {
      const list = await listMembers(world.owner.as, world.workspaceId);
      expect(list.find((m) => m.principalId === dan.id)).toMatchObject({ status: "suspended" });
    });
  });

  it("refuses the member list to members", async () => {
    const eve = await world.aPerson("Eve");
    expect(await outcome(listMembers(eve.as, world.workspaceId))).toBe("forbidden");
  });
});
