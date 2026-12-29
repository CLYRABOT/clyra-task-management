import { createDb, runMigrations, schema } from "@clyra/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  deleteTeam,
  listWorkspaceTeams,
  loadActor,
  purgeDeletedTeams,
  restoreTeam,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const DAY = 86_400_000;

describe.skipIf(!url)("Teams: deleting and restoring a team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;

  const sees = async (who: Person, teamId: string) =>
    (await loadActor(db, world.workspaceId, who.id)).teamIds.has(teamId);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Deleting");
    member = await world.aPerson("Member");
    await world.aTeam("Engineering", "ENG");
  });
  afterAll(() => pool.end());

  it("keeps the workspace's last team", async () => {
    // Given a workspace with a single team
    const solo = await aWorld(db, "Solo");
    const only = await solo.aTeam("Engineering", "ENG");
    const teams = await db
      .select({ id: schema.team.id })
      .from(schema.team)
      .where(eq(schema.team.workspaceId, solo.workspaceId));
    expect(teams.map((t) => t.id)).toEqual([only.id]);
    // Then it can't be deleted
    const del = deleteTeam(solo.owner.as, solo.workspaceId, only.id, { confirmKey: "ENG" });
    expect(await outcome(del)).toBe("conflict");
  });

  it("needs the team's key typed to confirm", async () => {
    const ops = await world.aTeam("Ops", "OPS");
    const del = deleteTeam(world.owner.as, world.workspaceId, ops.id, { confirmKey: "ENG" });
    expect(await outcome(del)).toBe("validation");
  });

  it("refuses members", async () => {
    const ops = await world.aTeam("Ops", "OPZ");
    const del = deleteTeam(member.as, world.workspaceId, ops.id, { confirmKey: "OPZ" });
    expect(await outcome(del)).toBe("forbidden");
  });

  describe("a deleted team", () => {
    let tmp = "";
    let deleted = "";
    let syncHead = 0;
    beforeAll(async () => {
      // Given a team with an issue, deleted by the owner, the key typed in lower case
      tmp = (await world.aTeam("Temp", "TMP")).id;
      await world.anIssue(tmp);
      syncHead = await world.syncHead();
      deleted = await outcome(
        deleteTeam(world.owner.as, world.workspaceId, tmp, { confirmKey: "tmp" }),
      );
    });

    it("accepts the key in any case", () => {
      expect(deleted).toBe("ok");
    });

    it("gives members no access to it", async () => {
      expect(await sees(member, tmp)).toBe(false);
    });

    it("gives admins no access to it either", async () => {
      expect(await sees(world.owner, tmp)).toBe(false);
    });

    it("is still listed to admins, marked deleted", async () => {
      const listed = (await listWorkspaceTeams(world.owner.as, world.workspaceId)).find(
        (t) => t.id === tmp,
      );
      expect(listed?.deletedAt).not.toBeNull();
    });

    it("tells everyone's replicas to recheck access, so it leaves open apps", async () => {
      const regroups = (await world.syncedSince(syncHead)).filter(
        (a) => a.modelId === tmp && a.action === "G",
      );
      expect(regroups.length).toBeGreaterThanOrEqual(2);
    });

    it("can't be restored by members", async () => {
      expect(await outcome(restoreTeam(member.as, world.workspaceId, tmp))).toBe("forbidden");
    });

    it("comes back with its key when an admin restores it, and members see it again", async () => {
      const back = await restoreTeam(world.owner.as, world.workspaceId, tmp);
      expect(back.key).toBe("TMP");
      expect(await sees(member, tmp)).toBe(true);
    });
  });

  describe("after the 30-day restore window", () => {
    let old = "";
    beforeAll(async () => {
      old = (await world.aTeam("Old", "OLD")).id;
      await deleteTeam(world.owner.as, world.workspaceId, old, { confirmKey: "OLD" });
      await db
        .update(schema.team)
        .set({ deletedAt: new Date(Date.now() - 31 * DAY) })
        .where(eq(schema.team.id, old));
    });

    it("refuses a restore", async () => {
      expect(await outcome(restoreTeam(world.owner.as, world.workspaceId, old))).toBe("conflict");
    });

    it("lets the prune purge the team for good", async () => {
      expect(await purgeDeletedTeams(db, { workspaceId: world.workspaceId })).toBe(1);
      const left = await db.select().from(schema.team).where(eq(schema.team.id, old));
      expect(left).toHaveLength(0);
    });
  });
});
