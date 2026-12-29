import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  createTeam,
  joinTeam,
  loadActor,
  setTeamParent,
  setTeamSubAccess,
  setTeamVisibility,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** How a command ended, with the refusal's message: "validation: Its parent team is private". */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return `${e.code}: ${e.message}`;
      throw e;
    },
  );

describe.skipIf(!url)("Sub-teams: under a private parent", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let mate: Person;
  let outsider: Person;
  let guest: Person;
  let keys = 0;

  /** Security (private, Mate on it) with a Red team sub-team created under it. */
  async function aPrivateParentWithSubTeam() {
    const n = ++keys;
    const parent = await createTeam(world.owner.as, world.workspaceId, {
      name: "Security",
      key: `SEC${n}`,
      private: true,
    });
    const sub = await createTeam(world.owner.as, world.workspaceId, {
      name: "Red team",
      key: `RED${n}`,
      parentId: parent.id,
    });
    await addTeamMember(world.owner.as, world.workspaceId, parent.id, { principalId: mate.id });
    return { parent: parent.id, sub: sub.id };
  }
  const restricted = (teamId: string) =>
    setTeamSubAccess(world.owner.as, world.workspaceId, teamId, { subAccess: "restricted" });
  const sees = async (who: Person, teamId: string) =>
    (await loadActor(db, world.workspaceId, who.id)).teamIds.has(teamId);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Private tree");
    mate = await world.aPerson("Mate");
    outsider = await world.aPerson("Outsider");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("a sub-team created under it", () => {
    it("is private and closed to the parent's members", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      const [row] = await db.select().from(schema.team).where(eq(schema.team.id, sub));
      expect(row).toMatchObject({ private: true, subAccess: "private" });
    });

    it("can't be made public", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      const open = setTeamVisibility(world.owner.as, world.workspaceId, sub, { private: false });
      expect(await refusal(open)).toMatch(/validation: Its parent team is private/);
    });

    it("is hidden from the parent's members while closed", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      expect(await sees(mate, sub)).toBe(false);
    });

    it("can't be joined by the parent's members while closed", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      expect(await outcome(joinTeam(mate.as, world.workspaceId, sub))).toBe("not_found");
    });
  });

  describe("a restricted sub-team", () => {
    it("is visible to the parent's members", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      await restricted(sub);
      expect(await sees(mate, sub)).toBe(true);
    });

    it("stays hidden from members who aren't on the parent", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      await restricted(sub);
      expect(await sees(outsider, sub)).toBe(false);
    });

    it("stays hidden from guests", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      await restricted(sub);
      expect(await sees(guest, sub)).toBe(false);
    });

    it("can be joined by the parent's members", async () => {
      const { sub } = await aPrivateParentWithSubTeam();
      await restricted(sub);
      await joinTeam(mate.as, world.workspaceId, sub);
      const rows = await db
        .select()
        .from(schema.teamMember)
        .where(and(eq(schema.teamMember.teamId, sub), eq(schema.teamMember.principalId, mate.id)));
      expect(rows).toHaveLength(1);
    });
  });

  it("offers the sub-team access setting only on private sub-teams", async () => {
    const { parent } = await aPrivateParentWithSubTeam();
    const set = setTeamSubAccess(world.owner.as, world.workspaceId, parent, {
      subAccess: "private",
    });
    expect(await refusal(set)).toMatch(/Only private sub-teams/);
  });

  it("refuses moving a public team under a private parent", async () => {
    const { parent } = await aPrivateParentWithSubTeam();
    const pub = (await world.aTeam("Public", `PUB${++keys}`)).id;
    const move = setTeamParent(world.owner.as, world.workspaceId, pub, { parentId: parent });
    expect(await refusal(move)).toMatch(/Security is private, so make this team private first/);
  });

  it("refuses making a parent private while it has public sub-teams", async () => {
    const n = ++keys;
    const open = (await world.aTeam("Open", `OPN${n}`)).id;
    await createTeam(world.owner.as, world.workspaceId, {
      name: "Open child",
      key: `OPC${n}`,
      parentId: open,
    });
    const hide = setTeamVisibility(world.owner.as, world.workspaceId, open, { private: true });
    expect(await refusal(hide)).toMatch(/Make its sub-teams private first/);
  });
});
