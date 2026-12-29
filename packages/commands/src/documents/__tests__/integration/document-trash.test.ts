import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDocument } from "../../../document-access/index.ts";
import {
  createDocument,
  createFavorite,
  deleteDocument,
  loadActor,
  purgeDeletedDocuments,
  purgeDocument,
  restoreDocument,
  visibleDocumentRootIds,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: trash, restore and purge", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;

  const aDocument = (title: string, parentId?: string) =>
    createDocument(world.owner.as, world.workspaceId, { id: newId(), title, parentId });
  const bodyName = (id: string) => `document:${id}:body`;
  /** A top page with one subpage that has a stored body. */
  const aTreeWithBody = async () => {
    const top = await aDocument("Top");
    const kid = await aDocument("Kid", top.id);
    await db.insert(schema.richDoc).values({
      name: bodyName(kid.id),
      workspaceId: world.workspaceId,
      state: new Uint8Array([0, 0]),
    });
    return { top: top.id, kid: kid.id };
  };
  const remove = (id: string) => deleteDocument(world.owner.as, world.workspaceId, id);
  const restore = (id: string) => restoreDocument(world.owner.as, world.workspaceId, id);
  const pageOf = (id: string) => loadDocument(db, world.workspaceId, id);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Trash");
  });
  afterAll(() => pool.end());

  describe("deleting", () => {
    it("takes a page's subpages with it", async () => {
      const { top, kid } = await aTreeWithBody();
      await remove(top);
      expect(await pageOf(kid)).toBeNull();
    });

    it("hides the deleted tree from its owner's documents", async () => {
      const { top } = await aTreeWithBody();
      await remove(top);
      const visible = await visibleDocumentRootIds(
        db,
        await loadActor(db, world.workspaceId, world.owner.id),
      );
      expect(visible.has(top)).toBe(false);
    });
  });

  describe("restoring", () => {
    it("refuses restoring a subpage while its parent is still deleted", async () => {
      const { top, kid } = await aTreeWithBody();
      await remove(top);
      expect(await outcome(restore(kid))).toBe("conflict");
    });

    it("brings the subpages back with the top page", async () => {
      const { top, kid } = await aTreeWithBody();
      await remove(top);
      await restore(top);
      expect((await pageOf(kid))?.doc.deletedAt).toBeNull();
    });
  });

  describe("purging a deleted tree", () => {
    let tree: { top: string; kid: string };
    let purged = false;

    beforeAll(async () => {
      tree = await aTreeWithBody();
      await remove(tree.top);
      purged = await purgeDocument(db, world.workspaceId, tree.top);
    });

    it("removes every page of the tree for good", async () => {
      expect(purged).toBe(true);
      const left = await db
        .select()
        .from(schema.document)
        .where(eq(schema.document.rootId, tree.top));
      expect(left).toEqual([]);
    });

    it("removes the pages' bodies too", async () => {
      const body = await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, bodyName(tree.kid)));
      expect(body).toEqual([]);
    });
  });

  describe("retention", () => {
    // Given a tree deleted 31 days ago (favorited by its owner), and one deleted just now
    let old = "";
    let oldPage = "";
    let fresh = "";
    let favoriteId = "";
    let head = 0;
    let count = 0;

    beforeAll(async () => {
      old = (await aDocument("Old")).id;
      oldPage = (await aDocument("Old page", old)).id;
      fresh = (await aDocument("Fresh")).id;
      favoriteId = (
        await createFavorite(world.owner.as, world.workspaceId, {
          id: newId(),
          target: { kind: "document", documentId: old },
        })
      ).id;
      await remove(old);
      await remove(fresh);
      await db
        .update(schema.document)
        .set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) })
        .where(eq(schema.document.rootId, old));
      // When the retention job runs
      head = await world.syncHead();
      count = await purgeDeletedDocuments(db, { workspaceId: world.workspaceId });
    });

    it("purges trees deleted over 30 days ago and keeps newer ones in the trash", async () => {
      expect(count).toBe(1);
      const left = await db
        .select({ id: schema.document.id })
        .from(schema.document)
        .where(eq(schema.document.workspaceId, world.workspaceId));
      const ids = left.map((r) => r.id);
      expect(ids).not.toContain(old);
      expect(ids).not.toContain(oldPage);
      expect(ids).toContain(fresh);
    });

    it("removes favorites of the purged tree and tells their owner's replicas", async () => {
      const synced = (await world.syncedSince(head)).map(
        (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
      );
      expect(synced).toContain(`favorite:D:user:${world.owner.id}`);
      expect(
        await db.select().from(schema.favorite).where(eq(schema.favorite.id, favoriteId)),
      ).toEqual([]);
    });
  });
});
