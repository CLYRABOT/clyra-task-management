import { createDb, runMigrations, schema } from "@clyra/db";
import { yStateToMarkdown } from "@clyra/richtext";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importDocuments } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** A page of an import with no body. */
const aPage = (key: string, parent: string | null) => ({ key, parent, title: key, markdown: "" });

describe.skipIf(!url)("Documents: importing markdown pages", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Import");
  });
  afterAll(() => pool.end());

  describe("a nested tree of pages", () => {
    let result: Awaited<ReturnType<typeof importDocuments>>;
    let byTitle: Map<string, typeof schema.document.$inferSelect>;
    const bodyOf = async (title: string) => {
      const name = `document:${byTitle.get(title)?.id}:body`;
      const rows = await db
        .select()
        .from(schema.richDoc)
        .where(inArray(schema.richDoc.name, [name]));
      return rows[0];
    };

    beforeAll(async () => {
      // Given a guide with two levels of subpages, and a separate notes page
      result = await importDocuments(world.owner.as, world.workspaceId, {
        pages: [
          { key: "guide", parent: null, title: "Guide", markdown: "Intro **bold**" },
          { key: "guide/setup", parent: "guide", title: "Setup", markdown: "- one\n- two" },
          { key: "guide/setup/deep", parent: "guide/setup", title: "Deep", markdown: "" },
          { key: "notes", parent: null, title: "Notes", markdown: "# Heading\n\ntext" },
        ],
      });
      const rows = await db
        .select()
        .from(schema.document)
        .where(inArray(schema.document.rootId, result.rootIds));
      byTitle = new Map(rows.map((r) => [r.title, r]));
    });

    it("creates every page, with one tree per top-level page", () => {
      expect(result.count).toBe(4);
      expect(result.rootIds).toHaveLength(2);
    });

    it("puts the top-level pages in the importer's My documents", () => {
      expect(byTitle.get("Guide")).toMatchObject({
        container: "personal",
        ownerId: world.owner.id,
        depth: 1,
      });
    });

    it("nests subpages under their parent, resolving through the top page", () => {
      expect(byTitle.get("Setup")).toMatchObject({ parentId: byTitle.get("Guide")?.id, depth: 2 });
      expect(byTitle.get("Deep")).toMatchObject({ rootId: byTitle.get("Guide")?.id, depth: 3 });
    });

    it("keeps each page's markdown as its text", () => {
      expect(byTitle.get("Guide")?.contentMd).toBe("Intro **bold**");
    });

    it("starts each page's editable body from its markdown", async () => {
      const setup = await bodyOf("Setup");
      expect(yStateToMarkdown(setup?.state ?? new Uint8Array())).toContain("two");
    });

    it("gives an empty page no body until someone writes in it", async () => {
      const names = [...byTitle.values()].map((r) => `document:${r.id}:body`);
      const bodies = await db
        .select({ name: schema.richDoc.name })
        .from(schema.richDoc)
        .where(inArray(schema.richDoc.name, names));
      expect(bodies).toHaveLength(3);
      expect(await bodyOf("Deep")).toBeUndefined();
    });
  });

  describe("trees it refuses", () => {
    const tryImport = (pages: ReturnType<typeof aPage>[]) =>
      outcome(importDocuments(world.owner.as, world.workspaceId, { pages }));

    it("refuses a subpage listed before its parent", async () => {
      expect(await tryImport([aPage("b", "a"), aPage("a", null)])).toBe("validation");
    });

    it("refuses the same page twice", async () => {
      expect(await tryImport([aPage("a", null), aPage("a", null)])).toBe("validation");
    });

    it("refuses a tree more than five levels deep", async () => {
      const sixLevels = ["1", "2", "3", "4", "5", "6"].map((k, i) =>
        aPage(k, i ? String(i) : null),
      );
      expect(await tryImport(sixLevels)).toBe("validation");
    });
  });
});
