import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  createTeam,
  findIssueByIdentifier,
  joinTeam,
  removeTeamMember,
  setTeamMemberRole,
  updateTeam,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: owners, members and team settings", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ada: Person;
  let bob: Person;
  let guest: Person;
  let keys = 0;

  /** A team Ada created (so she owns it) with Bob as a plain member. */
  async function adasTeamWithBob() {
    const team = await world.aTeam("Eng", `E${++keys}`, ada);
    await joinTeam(bob.as, world.workspaceId, team.id);
    return team;
  }
  const roleOn = async (teamId: string, who: Person) =>
    (
      await db
        .select({ role: schema.teamMember.role })
        .from(schema.teamMember)
        .where(and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, who.id)))
    )[0]?.role;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Teams");
    ada = await world.aPerson("Ada");
    bob = await world.aPerson("Bob");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("team roles", () => {
    it("makes the creator of a team its owner", async () => {
      const team = await world.aTeam("Mine", "MINE", ada);
      expect(await roleOn(team.id, ada)).toBe("owner");
    });

    it("makes people who join a team plain members", async () => {
      const team = await adasTeamWithBob();
      expect(await roleOn(team.id, bob)).toBe("member");
    });

    it("lets a team owner make a member an owner", async () => {
      const team = await adasTeamWithBob();
      await setTeamMemberRole(ada.as, world.workspaceId, team.id, {
        principalId: bob.id,
        role: "owner",
      });
      expect(await roleOn(team.id, bob)).toBe("owner");
    });

    it("refuses plain members changing anyone's team role", async () => {
      const team = await adasTeamWithBob();
      const promote = setTeamMemberRole(bob.as, world.workspaceId, team.id, {
        principalId: bob.id,
        role: "owner",
      });
      expect(await outcome(promote)).toBe("forbidden");
    });

    it("refuses making a guest a team owner", async () => {
      const team = await adasTeamWithBob();
      await addTeamMember(ada.as, world.workspaceId, team.id, { principalId: guest.id });
      const promote = setTeamMemberRole(ada.as, world.workspaceId, team.id, {
        principalId: guest.id,
        role: "owner",
      });
      expect(await outcome(promote)).toBe("validation");
    });
  });

  describe("a team always keeps an owner", () => {
    it("refuses demoting the last owner", async () => {
      const team = await adasTeamWithBob();
      const stepDown = setTeamMemberRole(ada.as, world.workspaceId, team.id, {
        principalId: ada.id,
        role: "member",
      });
      expect(await outcome(stepDown)).toBe("conflict");
    });

    it("refuses removing the last owner", async () => {
      const team = await adasTeamWithBob();
      const remove = removeTeamMember(ada.as, world.workspaceId, team.id, { principalId: ada.id });
      expect(await outcome(remove)).toBe("conflict");
    });

    it("lets the first owner step down once there is a second", async () => {
      // Given Bob was made a second owner
      const team = await adasTeamWithBob();
      await setTeamMemberRole(ada.as, world.workspaceId, team.id, {
        principalId: bob.id,
        role: "owner",
      });
      // When the second owner makes Ada a plain member
      await setTeamMemberRole(bob.as, world.workspaceId, team.id, {
        principalId: ada.id,
        role: "member",
      });
      expect(await roleOn(team.id, ada)).toBe("member");
    });
  });

  describe("who may change team settings", () => {
    it("lets plain members change the workflow by default", async () => {
      const team = await adasTeamWithBob();
      const change = updateTeam(bob.as, world.workspaceId, team.id, { autoCloseParent: true });
      expect(await outcome(change)).toBe("ok");
    });

    it("refuses plain members renaming the team", async () => {
      const team = await adasTeamWithBob();
      const rename = updateTeam(bob.as, world.workspaceId, team.id, { name: "Renamed" });
      expect(await outcome(rename)).toBe("forbidden");
    });

    it("takes the workflow away from plain members when settings are for owners", async () => {
      const team = await adasTeamWithBob();
      await updateTeam(ada.as, world.workspaceId, team.id, { settingsManage: "owners" });
      const change = updateTeam(bob.as, world.workspaceId, team.id, { autoCloseParent: false });
      expect(await outcome(change)).toBe("forbidden");
    });

    it("stops plain members removing others when member management is for owners", async () => {
      // Given a team where only owners manage members, with Bob and Carol on it
      const team = await adasTeamWithBob();
      const carol = await world.aPerson("Carol");
      await joinTeam(carol.as, world.workspaceId, team.id);
      await updateTeam(ada.as, world.workspaceId, team.id, { memberManage: "owners" });
      // Then Bob can't remove Carol
      const remove = removeTeamMember(bob.as, world.workspaceId, team.id, {
        principalId: carol.id,
      });
      expect(await outcome(remove)).toBe("forbidden");
    });

    it("refuses opening a private team to self-joining", async () => {
      const team = await createTeam(ada.as, world.workspaceId, {
        name: "Quiet",
        key: `Q${++keys}`,
        private: true,
      });
      const open = updateTeam(ada.as, world.workspaceId, team.id, { joinPolicy: "open" });
      expect(await outcome(open)).toBe("validation");
    });
  });

  describe("changing a team's key", () => {
    let teamId = "";
    let issueId = "";
    let number = 0;

    beforeAll(async () => {
      // Given team ENG, owned by Ada, with an issue and Bob as a plain member
      teamId = (await world.aTeam("Engineering", "ENG", ada)).id;
      await joinTeam(bob.as, world.workspaceId, teamId);
      const issue = await world.anIssue(teamId, {}, ada);
      issueId = issue.id;
      number = issue.number;
    });

    it("is refused for plain members", async () => {
      const rename = updateTeam(bob.as, world.workspaceId, teamId, { key: "BOB" });
      expect(await outcome(rename)).toBe("forbidden");
    });

    describe("once the owner renamed ENG to PLAT", () => {
      let renamed: Awaited<ReturnType<typeof updateTeam>>;
      beforeAll(async () => {
        renamed = await updateTeam(ada.as, world.workspaceId, teamId, { key: "PLAT" });
      });

      it("remembers the previous key", () => {
        expect(renamed).toMatchObject({ key: "PLAT", previousKeys: ["ENG"] });
      });

      it("gives the team's issues the new identifier", async () => {
        const found = await findIssueByIdentifier(ada.as, world.workspaceId, `PLAT-${number}`);
        expect(found.id).toBe(issueId);
      });

      it("keeps old identifiers opening the same issue", async () => {
        const found = await findIssueByIdentifier(ada.as, world.workspaceId, `ENG-${number}`);
        expect(found.id).toBe(issueId);
      });

      it("reserves the old key from other teams", async () => {
        const squat = createTeam(world.owner.as, world.workspaceId, {
          name: "Squatter",
          key: "ENG",
        });
        expect(await outcome(squat)).toBe("conflict");
      });

      it("lets the team take its old key back", async () => {
        const back = await updateTeam(ada.as, world.workspaceId, teamId, { key: "ENG" });
        expect(back).toMatchObject({ key: "ENG", previousKeys: ["PLAT"] });
      });
    });
  });
});
