import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate, yStateToMarkdown } from "@clyra/richtext";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  getDocumentVersion,
  listDocumentVersions,
  pruneDocumentVersions,
  restoreDocumentVersion,
  saveRichDoc,
  snapshotIdleDocuments,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
});

describe.skipIf(!url)("Documents: version history", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let guest: Person;

  const aWorkspaceDocument = async () =>
    (
      await createDocument(world.owner.as, world.workspaceId, {
        id: newId(),
        title: "Doc",
        place: { container: "workspace" },
      })
    ).id;
  const save = (by: Person, documentId: string, body: string) =>
    saveRichDoc(by.as, {
      name: `document:${documentId}:body`,
      workspaceId: world.workspaceId,
      state: jsonToYUpdate(text(body)),
    });
  const versions = (by: Person, documentId: string) =>
    listDocumentVersions(by.as, world.workspaceId, documentId);
  const pending = async (documentId: string) => {
    const [row] = await db
      .select({
        since: schema.document.versionPendingSince,
        authors: schema.document.versionAuthors,
      })
      .from(schema.document)
      .where(eq(schema.document.id, documentId));
    return row;
  };
  // The sweep looks at every document; making "idle" mean "saved before now + 1s" catches ours.
  const sweep = () => snapshotIdleDocuments(db, { idleMs: -1000, batch: 10_000 });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Versions");
    member = await world.aPerson("Member", "member");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("versions from idle documents", () => {
    // Given three saves by the owner, a member, then the owner again
    let d = "";
    beforeAll(async () => {
      d = await aWorkspaceDocument();
      await save(world.owner, d, "one");
      await save(member, d, "two");
      await save(world.owner, d, "three");
    });

    it("collects the authors of unsaved changes, without a version yet", async () => {
      expect((await pending(d))?.authors).toEqual([world.owner.id, member.id]);
      expect(await versions(world.owner, d)).toEqual([]);
    });

    describe("once the document goes idle", () => {
      beforeAll(() => sweep());

      it("stores one automatic version credited to every author", async () => {
        const [v] = await versions(member, d);
        expect(v).toMatchObject({ kind: "auto", authorIds: [world.owner.id, member.id] });
      });

      it("starts collecting authors afresh", async () => {
        expect(await pending(d)).toEqual({ since: null, authors: [] });
      });

      it("keeps the latest body in the version", async () => {
        const [v] = await versions(member, d);
        const full = await getDocumentVersion(member.as, world.workspaceId, d, v?.id ?? "");
        expect(full.body.content?.[0]?.content?.[0]?.text).toBe("three");
      });

      it("stores no duplicate when nothing changed since", async () => {
        await db
          .update(schema.document)
          .set({ versionPendingSince: new Date() })
          .where(eq(schema.document.id, d));
        await sweep();
        expect(await versions(world.owner, d)).toHaveLength(1);
      });
    });
  });

  it("stores a version at the next save after 30 minutes of continuous editing", async () => {
    // Given changes pending for 31 minutes
    const d = await aWorkspaceDocument();
    await save(world.owner, d, "draft");
    await db
      .update(schema.document)
      .set({ versionPendingSince: sql`now() - interval '31 minutes'` })
      .where(eq(schema.document.id, d));
    // When the editor saves again
    await save(world.owner, d, "draft, longer");
    // Then a version is stored without waiting for the document to go idle
    expect(await versions(world.owner, d)).toHaveLength(1);
    expect((await pending(d))?.since).toBeNull();
  });

  describe("restoring a version", () => {
    // Given a version saying "first", then a current body saying "second"
    let d = "";
    let firstId = "";
    let restored: Awaited<ReturnType<typeof restoreDocumentVersion>>;

    beforeAll(async () => {
      d = await aWorkspaceDocument();
      await save(world.owner, d, "first");
      await sweep();
      firstId = (await versions(world.owner, d))[0]?.id ?? "";
      await save(world.owner, d, "second");
      // When a member restores the first version
      restored = await restoreDocumentVersion(member.as, world.workspaceId, d, firstId);
    });

    it("returns the old body", () => {
      expect(restored.body.content?.[0]?.content?.[0]?.text).toBe("first");
    });

    it("first keeps the current body as a restore version, credited to its author and the restorer", async () => {
      const list = await versions(world.owner, d);
      expect(list.map((v) => v.kind)).toEqual(["restore", "auto"]);
      expect(list[0]?.authorIds).toEqual([world.owner.id, member.id]);
      const [kept] = await db
        .select()
        .from(schema.richDocVersion)
        .where(eq(schema.richDocVersion.id, list[0]?.id ?? ""));
      expect(yStateToMarkdown(kept?.state ?? new Uint8Array()).trim()).toBe("second");
    });

    it("treats a workspace document as missing when a guest looks at or restores its versions", async () => {
      expect(await outcome(versions(guest, d))).toBe("not_found");
      expect(await outcome(restoreDocumentVersion(guest.as, world.workspaceId, d, firstId))).toBe(
        "not_found",
      );
    });

    it("treats an unknown version as missing", async () => {
      expect(await outcome(getDocumentVersion(world.owner.as, world.workspaceId, d, newId()))).toBe(
        "not_found",
      );
    });
  });

  it("prunes versions over a year old but keeps each document's latest 50", async () => {
    // Given 55 versions, all over two years old
    const d = await aWorkspaceDocument();
    const state = jsonToYUpdate(text("old"));
    await db.insert(schema.richDocVersion).values(
      Array.from({ length: 55 }, (_, i) => ({
        id: newId(),
        workspaceId: world.workspaceId,
        name: `document:${d}:body`,
        documentId: d,
        state,
        createdAt: new Date(Date.now() - (800 - i) * 86_400_000),
      })),
    );
    await pruneDocumentVersions(db);
    expect(await versions(world.owner, d)).toHaveLength(50);
  });
});
