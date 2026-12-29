import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTeam,
  joinTeam,
  listAuditEntries,
  listWorkspaceTeams,
  removeTeamMember,
  updateTeam,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: joining and leaving", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ada: Person;
  let bob: Person;
  let guest: Person;
  let keys = 0;

  const anOpenTeam = () => world.aTeam("Design", `D${++keys}`);
  const aPrivateTeamBy = (by: Person) =>
    createTeam(by.as, world.workspaceId, { name: "Secret", key: `S${++keys}`, private: true });
  const isOn = async (teamId: string, who: Person) =>
    (
      await db
        .select({ id: schema.teamMember.id })
        .from(schema.teamMember)
        .where(and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, who.id)))
    ).length > 0;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Joining");
    ada = await world.aPerson("Ada");
    bob = await world.aPerson("Bob");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("joining", () => {
    it("lets a member join an open public team themselves", async () => {
      const team = await anOpenTeam();
      expect(await outcome(joinTeam(bob.as, world.workspaceId, team.id))).toBe("ok");
      expect(await isOn(team.id, bob)).toBe(true);
    });

    it("treats joining twice as harmless", async () => {
      const team = await anOpenTeam();
      await joinTeam(bob.as, world.workspaceId, team.id);
      expect(await outcome(joinTeam(bob.as, world.workspaceId, team.id))).toBe("ok");
    });

    it("never lets a guest join on their own", async () => {
      const team = await anOpenTeam();
      expect(await outcome(joinTeam(guest.as, world.workspaceId, team.id))).toBe("not_found");
    });

    it("refuses self-joining an invite-only team", async () => {
      const team = await anOpenTeam();
      await updateTeam(world.owner.as, world.workspaceId, team.id, { joinPolicy: "invite" });
      expect(await outcome(joinTeam(ada.as, world.workspaceId, team.id))).toBe("forbidden");
    });

    it("hides a private team from members who try to join it", async () => {
      const team = await aPrivateTeamBy(world.owner);
      expect(await outcome(joinTeam(ada.as, world.workspaceId, team.id))).toBe("not_found");
    });
  });

  describe("leaving", () => {
    it("lets anyone leave a team", async () => {
      const team = await anOpenTeam();
      await joinTeam(bob.as, world.workspaceId, team.id);
      const leave = removeTeamMember(bob.as, world.workspaceId, team.id, { principalId: bob.id });
      expect(await outcome(leave)).toBe("ok");
    });

    it("refuses the last owner leaving", async () => {
      const team = await anOpenTeam();
      const leave = removeTeamMember(world.owner.as, world.workspaceId, team.id, {
        principalId: world.owner.id,
      });
      expect(await outcome(leave)).toBe("conflict");
    });
  });

  describe("admins and every team in the workspace", () => {
    it("lists private teams to admins, with members and owners", async () => {
      const secret = await aPrivateTeamBy(ada);
      const row = (await listWorkspaceTeams(world.owner.as, world.workspaceId)).find(
        (t) => t.id === secret.id,
      );
      expect(row).toMatchObject({
        private: true,
        joined: false,
        memberCount: 1,
        ownerIds: [ada.id],
      });
    });

    it("refuses the full team list to members", async () => {
      expect(await outcome(listWorkspaceTeams(ada.as, world.workspaceId))).toBe("forbidden");
    });

    describe("when an admin joins a private team", () => {
      let secretId = "";
      let joined = "";
      beforeAll(async () => {
        secretId = (await aPrivateTeamBy(ada)).id;
        joined = await outcome(joinTeam(world.owner.as, world.workspaceId, secretId));
      });

      it("lets them in", async () => {
        expect(joined).toBe("ok");
        const row = (await listWorkspaceTeams(world.owner.as, world.workspaceId)).find(
          (t) => t.id === secretId,
        );
        expect(row?.joined).toBe(true);
      });

      it("records it in the audit log", async () => {
        const { entries } = await listAuditEntries(world.owner.as, world.workspaceId, {});
        expect(entries.some((e) => e.type === "team.admin_joined")).toBe(true);
      });
    });
  });
});
