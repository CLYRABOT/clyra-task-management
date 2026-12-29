import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDocument } from "../../../document-access/index.ts";
import {
  createDocument,
  deleteDocument,
  loadActor,
  moveDocument,
  visibleDocumentRootIds,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: nesting and moving pages", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let teamId = "";

  const aDocument = (by: Person, input: Omit<Parameters<typeof createDocument>[2], "id">) =>
    createDocument(by.as, world.workspaceId, { id: newId(), ...input });
  /** A personal tree of `levels` pages, one under the other; returns the top and bottom page. */
  const aChain = async (levels: number, by: Person = world.owner) => {
    const top = await aDocument(by, { title: "Level 1" });
    let bottom = top.id;
    for (let level = 2; level <= levels; level++)
      bottom = (await aDocument(by, { title: `Level ${level}`, parentId: bottom })).id;
    return { top: top.id, bottom };
  };
  const pageOf = async (id: string) => (await loadDocument(db, world.workspaceId, id))?.doc;
  const move = (by: Person, id: string, to: Parameters<typeof moveDocument>[3]) =>
    moveDocument(by.as, world.workspaceId, id, to);
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Tree");
    member = await world.aPerson("Member", "member");
    teamId = (await world.aTeam()).id;
  });
  afterAll(() => pool.end());

  describe("nesting", () => {
    it("nests pages five levels deep, each taking its place from the top page", async () => {
      // Given a team document, and four levels of pages a member adds under it
      const top = await aDocument(world.owner, {
        title: "L1",
        place: { container: "team", teamId },
      });
      let parent = top.id;
      for (let level = 2; level <= 5; level++)
        parent = (await aDocument(member, { title: `L${level}`, parentId: parent })).id;
      // Then the deepest page lives in the team, through the top page
      expect(await pageOf(parent)).toMatchObject({
        depth: 5,
        rootId: top.id,
        container: "team",
        teamId,
      });
    });

    it("refuses a sixth level", async () => {
      const { bottom } = await aChain(5);
      expect(await outcome(aDocument(world.owner, { title: "L6", parentId: bottom }))).toBe(
        "validation",
      );
    });
  });

  describe("moving a subtree under another page", () => {
    // Given a personal tree A > B > C, and a workspace document
    let a = "";
    let b = "";
    let c = "";
    let workspaceDoc = "";
    let head = 0;
    let moved: Awaited<ReturnType<typeof moveDocument>>;

    beforeAll(async () => {
      a = (await aDocument(world.owner, { title: "A" })).id;
      b = (await aDocument(world.owner, { title: "B", parentId: a })).id;
      c = (await aDocument(world.owner, { title: "C", parentId: b })).id;
      workspaceDoc = (
        await aDocument(world.owner, { title: "Other", place: { container: "workspace" } })
      ).id;
      // When B (with C) moves under the workspace document
      head = await world.syncHead();
      moved = await move(world.owner, b, { parentId: workspaceDoc });
    });

    it("takes the moved page into the new tree and its place", () => {
      expect(moved).toMatchObject({
        rootId: workspaceDoc,
        depth: 2,
        parentId: workspaceDoc,
        container: "workspace",
      });
    });

    it("takes the moved page's subpages along", async () => {
      expect(await pageOf(c)).toMatchObject({ rootId: workspaceDoc, depth: 3 });
    });

    it("syncs the moved pages to the new tree's groups", async () => {
      expect(await syncedSince(head)).toContain(
        `document:I:wsm:${world.workspaceId},user:${world.owner.id}`,
      );
    });

    it("shows the new tree to workspace members", async () => {
      const visible = await visibleDocumentRootIds(
        db,
        await loadActor(db, world.workspaceId, member.id),
      );
      expect(visible.has(workspaceDoc)).toBe(true);
    });

    it("refuses moving a page under its own subpage", async () => {
      const { top, bottom } = await aChain(3);
      expect(await outcome(move(world.owner, top, { parentId: bottom }))).toBe("validation");
    });
  });

  describe("taking a page out to the top", () => {
    it("makes it a tree of its own in the mover's My documents, subpages included", async () => {
      // Given a member's page B > C inside a workspace document
      const wide = await aDocument(world.owner, {
        title: "Shared",
        place: { container: "workspace" },
      });
      const b = await aDocument(member, { title: "B", parentId: wide.id });
      const c = await aDocument(member, { title: "C", parentId: b.id });
      // When the member takes B out to My documents
      const out = await move(member, b.id, { parentId: null, place: { container: "personal" } });
      // Then B heads its own tree, owned by the member
      expect(out).toMatchObject({
        rootId: b.id,
        depth: 1,
        ownerId: member.id,
        container: "personal",
      });
      expect(await pageOf(c.id)).toMatchObject({ rootId: b.id, depth: 2 });
    });
  });

  it("refuses a move that would make the tree more than five levels deep", async () => {
    // Given a four-level tree and a page at level two
    const { top } = await aChain(4);
    const { bottom: levelTwo } = await aChain(2);
    expect(await outcome(move(world.owner, top, { parentId: levelTwo }))).toBe("validation");
  });

  describe("a whole tree belongs to its owner", () => {
    const aWorkspaceTree = async () => {
      const wide = await aDocument(world.owner, {
        title: "Wide",
        place: { container: "workspace" },
      });
      const page = await aDocument(member, { title: "Page", parentId: wide.id });
      return { wide: wide.id, page: page.id };
    };

    it("refuses an editor deleting the top page", async () => {
      const { wide } = await aWorkspaceTree();
      expect(await outcome(deleteDocument(member.as, world.workspaceId, wide))).toBe("forbidden");
    });

    it("refuses an editor moving the top page", async () => {
      const { wide } = await aWorkspaceTree();
      expect(
        await outcome(move(member, wide, { parentId: null, place: { container: "personal" } })),
      ).toBe("forbidden");
    });

    it("lets an editor delete a page inside it", async () => {
      const { page } = await aWorkspaceTree();
      expect(await outcome(deleteDocument(member.as, world.workspaceId, page))).toBe("ok");
    });
  });
});
