import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { yStateToMarkdown } from "@clyra/richtext";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace, importDocuments } from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("markdown import", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let ws = "";
  const as = (principalId: string) => ({ db, principalId });

  beforeAll(async () => {
    await runMigrations(url);
    owner = newId();
    await db
      .insert(schema.user)
      .values({ id: owner, name: "owner", username: owner, email: `owner.${tag}@example.com` });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    ws =
      (await createWorkspace(as(owner), { name: "Imp", urlKey: `imp-${tag}`, logoUrl: null }))
        ?.id ?? "";
  });
  afterAll(async () => {
    await pool.end();
  });

  it("creates nested pages in My documents with their markdown bodies", async () => {
    const result = await importDocuments(as(owner), ws, {
      pages: [
        { key: "guide", parent: null, title: "Guide", markdown: "Intro **bold**" },
        { key: "guide/setup", parent: "guide", title: "Setup", markdown: "- one\n- two" },
        { key: "guide/setup/deep", parent: "guide/setup", title: "Deep", markdown: "" },
        { key: "notes", parent: null, title: "Notes", markdown: "# Heading\n\ntext" },
      ],
    });
    expect(result.count).toBe(4);
    expect(result.rootIds).toHaveLength(2);
    const rows = await db.select().from(schema.document).where(eq(schema.document.workspaceId, ws));
    const byTitle = new Map(rows.map((r) => [r.title, r]));
    expect(byTitle.get("Guide")).toMatchObject({ container: "personal", ownerId: owner, depth: 1 });
    expect(byTitle.get("Setup")).toMatchObject({ parentId: byTitle.get("Guide")?.id, depth: 2 });
    expect(byTitle.get("Deep")).toMatchObject({ rootId: byTitle.get("Guide")?.id, depth: 3 });
    expect(byTitle.get("Guide")?.contentMd).toBe("Intro **bold**");
    const bodies = await db
      .select()
      .from(schema.richDoc)
      .where(
        inArray(
          schema.richDoc.name,
          rows.map((r) => `document:${r.id}:body`),
        ),
      );
    // The empty page has no body yet; the others start from their markdown.
    expect(bodies).toHaveLength(3);
    const setup = bodies.find((b) => b.name === `document:${byTitle.get("Setup")?.id}:body`);
    expect(yStateToMarkdown(setup?.state ?? new Uint8Array())).toContain("two");
  });

  it("refuses a tree that's out of order, too deep or has duplicate pages", async () => {
    const page = (key: string, parent: string | null) => ({
      key,
      parent,
      title: key,
      markdown: "",
    });
    await expect(
      importDocuments(as(owner), ws, { pages: [page("b", "a"), page("a", null)] }),
    ).rejects.toMatchObject({ code: "validation" });
    await expect(
      importDocuments(as(owner), ws, { pages: [page("a", null), page("a", null)] }),
    ).rejects.toMatchObject({ code: "validation" });
    const chain = ["1", "2", "3", "4", "5", "6"].map((k, i) => page(k, i ? String(i) : null));
    await expect(importDocuments(as(owner), ws, { pages: chain })).rejects.toMatchObject({
      code: "validation",
    });
  });
});
