import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  createTeam,
  deleteTeam,
  removeTeamMember,
  retireTeam,
  setTeamParent,
} from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** How a command ended, with the refusal's message: "validation: Sub-teams can't…". */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return `${e.code}: ${e.message}`;
      throw e;
    },
  );

describe.skipIf(!url)("Sub-teams: nesting teams", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let mate: Person;
  let guest: Person;
  let keys = 0;

  /** A top-level team and a sub-team under it, both made by the owner. */
  async function aParentWithSubTeam(parentName = "Platform", subName = "API") {
    const n = ++keys;
    const parent = await world.aTeam(parentName, `P${n}`);
    const sub = await createTeam(world.owner.as, world.workspaceId, {
      name: subName,
      key: `S${n}`,
      parentId: parent.id,
    });
    return { parent: parent.id, sub: sub.id, parentKey: `P${n}` };
  }
  const parentOf = async (teamId: string) =>
    (await db.select().from(schema.team).where(eq(schema.team.id, teamId)))[0]?.parentId;
  const isOn = async (teamId: string, who: Person) =>
    (
      await db
        .select()
        .from(schema.teamMember)
        .where(and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.principalId, who.id)))
    ).length > 0;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Tree");
    mate = await world.aPerson("Mate");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("the tree", () => {
    it("creates a team under a parent", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      expect(await parentOf(sub)).toBe(parent);
    });

    it("allows one level only: a sub-team can't have sub-teams", async () => {
      const { sub } = await aParentWithSubTeam();
      const deeper = createTeam(world.owner.as, world.workspaceId, {
        name: "Deep",
        key: `D${++keys}`,
        parentId: sub,
      });
      expect(await refusal(deeper)).toMatch(/validation: Sub-teams can't have sub-teams/);
    });

    it("refuses putting a team under one of its own sub-teams", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      const loop = setTeamParent(world.owner.as, world.workspaceId, parent, { parentId: sub });
      expect(await refusal(loop)).toMatch(
        /validation: A team can't sit under one of its own sub-teams/,
      );
    });

    it("refuses a team as its own parent", async () => {
      const { parent } = await aParentWithSubTeam();
      const self = setTeamParent(world.owner.as, world.workspaceId, parent, { parentId: parent });
      expect(await refusal(self)).toMatch(/own parent/);
    });

    it("moves a sub-team to the top level and back under its parent", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      const top = await setTeamParent(world.owner.as, world.workspaceId, sub, { parentId: null });
      expect(top.parentId).toBeNull();
      const back = await setTeamParent(world.owner.as, world.workspaceId, sub, {
        parentId: parent,
      });
      expect(back.parentId).toBe(parent);
    });
  });

  describe("a parent with live sub-teams", () => {
    it("can't be deleted", async () => {
      const { parent, parentKey } = await aParentWithSubTeam("Platform", "API");
      const del = deleteTeam(world.owner.as, world.workspaceId, parent, { confirmKey: parentKey });
      expect(await refusal(del)).toMatch(/conflict: Move or delete its sub-teams \(API\)/);
    });

    it("can't be retired", async () => {
      const { parent } = await aParentWithSubTeam();
      const retire = retireTeam(world.owner.as, world.workspaceId, parent, { openIssues: "keep" });
      expect(await refusal(retire)).toMatch(/conflict: Move or delete its sub-teams/);
    });
  });

  describe("members of sub-teams", () => {
    it("makes a member join the parent before the sub-team", async () => {
      const { sub } = await aParentWithSubTeam("Web", "UI");
      const add = addTeamMember(world.owner.as, world.workspaceId, sub, { principalId: mate.id });
      expect(await refusal(add)).toMatch(/conflict: Join Web first/);
    });

    it("lets a member on the parent be added to the sub-team", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      await addTeamMember(world.owner.as, world.workspaceId, parent, { principalId: mate.id });
      await addTeamMember(world.owner.as, world.workspaceId, sub, { principalId: mate.id });
      expect(await isOn(sub, mate)).toBe(true);
    });

    it("lets a guest be added straight to a sub-team", async () => {
      const { sub } = await aParentWithSubTeam();
      await addTeamMember(world.owner.as, world.workspaceId, sub, { principalId: guest.id });
      expect(await isOn(sub, guest)).toBe(true);
    });

    it("takes someone who leaves the parent off its sub-teams too", async () => {
      // Given Mate on the parent and on its sub-team
      const { parent, sub } = await aParentWithSubTeam();
      await addTeamMember(world.owner.as, world.workspaceId, parent, { principalId: mate.id });
      await addTeamMember(world.owner.as, world.workspaceId, sub, { principalId: mate.id });
      // When Mate leaves the parent
      await removeTeamMember(mate.as, world.workspaceId, parent, { principalId: mate.id });
      // Then Mate is on neither
      expect(await isOn(parent, mate)).toBe(false);
      expect(await isOn(sub, mate)).toBe(false);
    });

    it("refuses moving a team under a parent its members aren't on", async () => {
      const web = (await world.aTeam("Web", `W${++keys}`)).id;
      const docs = (await world.aTeam("Docs", `DC${++keys}`)).id;
      await addTeamMember(world.owner.as, world.workspaceId, docs, { principalId: mate.id });
      const move = setTeamParent(world.owner.as, world.workspaceId, docs, { parentId: web });
      expect(await refusal(move)).toMatch(/conflict: 1 member isn't on Web/);
    });

    it("refuses creating a sub-team under a team the creator isn't on", async () => {
      const solo = (await world.aTeam("Solo", `SL${++keys}`, mate)).id;
      const nested = createTeam(world.owner.as, world.workspaceId, {
        name: "Nested",
        key: `N${++keys}`,
        parentId: solo,
      });
      expect(await refusal(nested)).toMatch(/Join the parent team first|not_found/);
    });
  });
});
