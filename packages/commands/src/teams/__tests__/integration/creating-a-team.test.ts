import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTeam, updateWorkspaceFeatures } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: creating a team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ada: Person;
  let bob: Person;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Creating");
    ada = await world.aPerson("Ada");
    bob = await world.aPerson("Bob");
  });
  afterAll(() => pool.end());

  describe("who may create teams", () => {
    // These change a workspace setting, so each case gets its own workspace.
    let ws: World;
    let member: Person;
    let guest: Person;
    beforeAll(async () => {
      ws = await aWorld(db, "Team creation");
      member = await ws.aPerson("Member");
      guest = await ws.aPerson("Guest", "guest");
    });
    const create = (by: Person, key: string) =>
      createTeam(by.as, ws.workspaceId, { name: `Team ${key}`, key });
    const limitTo = (teamCreation: "admins" | "members") =>
      updateWorkspaceFeatures(ws.owner.as, ws.workspaceId, { teamCreation });

    it("lets members create teams by default", async () => {
      await limitTo("members");
      expect(await outcome(create(member, "MEM"))).toBe("ok");
    });

    it("never lets guests create teams", async () => {
      await limitTo("members");
      expect(await outcome(create(guest, "GST"))).toBe("forbidden");
    });

    it("refuses members limiting team creation", async () => {
      const limit = updateWorkspaceFeatures(member.as, ws.workspaceId, { teamCreation: "admins" });
      expect(await outcome(limit)).toBe("forbidden");
    });

    it("stops members creating teams once admins limit it to themselves", async () => {
      await limitTo("admins");
      expect(await outcome(create(member, "ADA"))).toBe("forbidden");
    });

    it("still lets admins create teams when it's limited to them", async () => {
      await limitTo("admins");
      expect(await outcome(create(ws.owner, "OPS"))).toBe("ok");
    });
  });

  it("creates a private team as invite-only", async () => {
    const team = await createTeam(ada.as, world.workspaceId, {
      name: "Quiet",
      key: "QUI",
      private: true,
    });
    expect(team).toMatchObject({ private: true, joinPolicy: "invite" });
  });

  describe("copying another team's setup", () => {
    let copyId = "";
    let copy: Awaited<ReturnType<typeof createTeam>>;

    beforeAll(async () => {
      // Given a Source team with 3-week cycles, auto-close, an Icebox status and an Area label group
      const src = (await world.aTeam("Source", "SRC")).id;
      await db
        .update(schema.team)
        .set({ cyclesEnabled: true, cycleDurationWeeks: 3, autoCloseParent: true })
        .where(eq(schema.team.id, src));
      await db.insert(schema.workflowState).values({
        id: newId(),
        workspaceId: world.workspaceId,
        teamId: src,
        name: "Icebox",
        type: "backlog",
        color: "#888888",
        position: 99,
      });
      const group = newId();
      await db.insert(schema.label).values([
        {
          id: group,
          workspaceId: world.workspaceId,
          teamId: src,
          name: "Area",
          color: "#111111",
          isGroup: true,
        },
        {
          id: newId(),
          workspaceId: world.workspaceId,
          teamId: src,
          name: "API",
          color: "#222222",
          parentId: group,
        },
      ]);
      // When Ada creates a team copied from it, in her own time zone
      copy = await createTeam(ada.as, world.workspaceId, {
        name: "Copy",
        key: "CPY",
        timeZone: "Asia/Tashkent",
        copyFromTeamId: src,
      });
      copyId = copy.id;
    });

    it("copies the cycle and workflow rules, but keeps its own time zone", () => {
      expect(copy).toMatchObject({
        cyclesEnabled: true,
        cycleDurationWeeks: 3,
        autoCloseParent: true,
        timeZone: "Asia/Tashkent",
      });
    });

    it("copies the statuses", async () => {
      const states = await db
        .select()
        .from(schema.workflowState)
        .where(eq(schema.workflowState.teamId, copyId));
      expect(states.map((s) => s.name)).toContain("Icebox");
    });

    it("copies label groups with their labels", async () => {
      const labels = await db.select().from(schema.label).where(eq(schema.label.teamId, copyId));
      const area = labels.find((l) => l.name === "Area");
      expect(area?.isGroup).toBe(true);
      expect(labels.find((l) => l.name === "API")?.parentId).toBe(area?.id);
    });

    it("never copies members: only the creator is on the new team", async () => {
      const members = await db
        .select()
        .from(schema.teamMember)
        .where(eq(schema.teamMember.teamId, copyId));
      expect(members.map((m) => m.principalId)).toEqual([ada.id]);
    });

    it("refuses copying a team the creator can't see", async () => {
      const hidden = await createTeam(ada.as, world.workspaceId, {
        name: "Hidden",
        key: "HID",
        private: true,
      });
      const peek = createTeam(bob.as, world.workspaceId, {
        name: "Peek",
        key: "PEK",
        copyFromTeamId: hidden.id,
      });
      expect(await outcome(peek)).toBe("not_found");
    });
  });
});
