import { createDb, runMigrations } from "@clyra/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkUsername, updateProfile, updateUsername } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace: usernames and profiles", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;

  /** The last thing synced about `who` to the workspace since `head`. */
  const lastSyncedAbout = async (who: Person, head: number) =>
    (await world.syncedSince(head)).filter((a) => a.modelId === who.id).at(-1);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Profiles");
  });
  afterAll(() => pool.end());

  describe("choosing a username", () => {
    let una: Person;
    let ben: Person;
    let handle = "";
    let head = 0;
    beforeAll(async () => {
      // Given Una picked a handle, typed in capitals
      una = await world.aPerson("Una");
      ben = await world.aPerson("Ben");
      handle = `una.${world.tag}`.slice(0, 32);
      head = await world.syncHead();
      await updateUsername(una.as, { username: handle.toUpperCase() });
    });

    it("stores it in lower case, as still available to its holder", async () => {
      expect(await checkUsername(una.as, handle)).toEqual({ username: handle, available: true });
    });

    it("shows it as taken to everyone else", async () => {
      expect(await checkUsername(ben.as, handle)).toEqual({ username: handle, available: false });
    });

    it("refuses a username someone else has", async () => {
      expect(await outcome(updateUsername(ben.as, { username: handle }))).toBe("conflict");
    });

    it("refuses a username that's too short", async () => {
      expect(await outcome(updateUsername(ben.as, { username: "x" }))).toBe("validation");
    });

    it("syncs the new username to the workspace", async () => {
      expect((await lastSyncedAbout(una, head))?.data).toEqual({ username: handle });
    });
  });

  it("sends a profile change to teammates through the workspace sync stream", async () => {
    const grace = await world.aPerson("Profile");
    const head = await world.syncHead();
    await updateProfile(grace.as, {
      firstName: "Grace",
      lastName: "Hopper",
      image: null,
      productUpdates: false,
    });
    expect(await lastSyncedAbout(grace, head)).toMatchObject({
      model: "user",
      action: "U",
      syncGroups: [`ws:${world.workspaceId}`],
      data: { id: grace.id, name: "Grace Hopper", displayName: "Grace", role: "member" },
    });
  });
});
