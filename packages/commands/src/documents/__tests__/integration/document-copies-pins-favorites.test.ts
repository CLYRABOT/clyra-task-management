import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate, yStateToMarkdown } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createFavorite,
  duplicateDocument,
  pinDocument,
  unpinDocument,
  updateDocumentPin,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: copies, pins and favorites", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;

  const aWorkspaceDocument = (title: string) =>
    createDocument(world.owner.as, world.workspaceId, {
      id: newId(),
      title,
      place: { container: "workspace" },
    });
  const anOwnersPersonalDocument = () =>
    createDocument(world.owner.as, world.workspaceId, { id: newId(), title: "Fav" });
  const pin = (by: Person, documentId: string) =>
    pinDocument(by.as, world.workspaceId, documentId, { id: newId() });
  const favorite = (by: Person, documentId: string) =>
    createFavorite(by.as, world.workspaceId, {
      id: newId(),
      target: { kind: "document", documentId },
    });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Copies");
    member = await world.aPerson("Member", "member");
  });
  afterAll(() => pool.end());

  describe("duplicating a page", () => {
    // Given a workspace spec whose body says "The body", which a member duplicates
    let copy: Awaited<ReturnType<typeof duplicateDocument>>;

    beforeAll(async () => {
      const spec = await aWorkspaceDocument("Spec");
      await db.insert(schema.richDoc).values({
        name: `document:${spec.id}:body`,
        workspaceId: world.workspaceId,
        state: Buffer.from(
          jsonToYUpdate({
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "The body" }] }],
          }),
        ),
      });
      copy = await duplicateDocument(member.as, world.workspaceId, spec.id, { id: newId() });
    });

    it("makes a '(copy)' tree of its own, owned by whoever duplicated it", () => {
      expect(copy).toMatchObject({ title: "Spec (copy)", ownerId: member.id, rootId: copy.id });
    });

    it("copies the body", async () => {
      const [body] = await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, `document:${copy.id}:body`));
      expect(yStateToMarkdown(body?.state ?? new Uint8Array()).trim()).toBe("The body");
    });
  });

  describe("pins", () => {
    it("keeps a single pin when a page is pinned twice", async () => {
      const d = await aWorkspaceDocument("Pinned");
      const first = await pin(member, d.id);
      expect((await pin(member, d.id)).id).toBe(first.id);
    });

    it("removes the person's pin on unpin", async () => {
      const d = await aWorkspaceDocument("Unpinned");
      await pin(member, d.id);
      await unpinDocument(member.as, world.workspaceId, d.id);
      const pins = await db
        .select()
        .from(schema.documentPin)
        .where(
          and(eq(schema.documentPin.userId, member.id), eq(schema.documentPin.documentId, d.id)),
        );
      expect(pins).toEqual([]);
    });

    it("lets a person reorder their pins", async () => {
      const d = await anOwnersPersonalDocument();
      const mine = await pin(world.owner, d.id);
      const moved = await updateDocumentPin(world.owner.as, world.workspaceId, mine.id, {
        sortOrder: -5,
      });
      expect(moved.sortOrder).toBe(-5);
    });

    it("treats someone else's pin as missing", async () => {
      const d = await anOwnersPersonalDocument();
      const ownersPin = await pin(world.owner, d.id);
      expect(
        await outcome(
          updateDocumentPin(member.as, world.workspaceId, ownersPin.id, { sortOrder: 3 }),
        ),
      ).toBe("not_found");
    });
  });

  describe("favorites", () => {
    it("favorites a document the person can open", async () => {
      const d = await anOwnersPersonalDocument();
      expect(await favorite(world.owner, d.id)).toMatchObject({
        kind: "document",
        documentId: d.id,
      });
    });

    it("treats a document the person can't open as missing", async () => {
      const d = await anOwnersPersonalDocument();
      expect(await outcome(favorite(member, d.id))).toBe("not_found");
    });
  });
});
