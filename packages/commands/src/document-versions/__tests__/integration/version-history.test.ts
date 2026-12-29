import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate, yStateToMarkdown } from "@clyra/richtext";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createWorkspace,
  getDocumentVersion,
  listDocumentVersions,
  pruneDocumentVersions,
  restoreDocumentVersion,
  saveRichDoc,
  snapshotIdleDocuments,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
});

describe.skipIf(!url)("document versions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const newDoc = async () =>
    createDocument(as(owner), ws, { id: newId(), title: "Doc", place: { container: "workspace" } });
  const save = (who: string, docId: string, body: string) =>
    saveRichDoc(as(who), {
      name: `document:${docId}:body`,
      workspaceId: ws,
      state: jsonToYUpdate(text(body)),
    });
  const pending = async (docId: string) => {
    const [row] = await db
      .select({
        since: schema.document.versionPendingSince,
        authors: schema.document.versionAuthors,
      })
      .from(schema.document)
      .where(eq(schema.document.id, docId));
    return row;
  };
  // The sweep looks at every document; making "idle" mean "saved before now + 1s" catches ours.
  const sweep = () => snapshotIdleDocuments(db, { idleMs: -1000, batch: 10_000 });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Ver", urlKey: `ver-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const [p, role] of [
      [member, "member"],
      [guest, "guest"],
    ] as const)
      await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId: p, role });
  });
  afterAll(async () => {
    await pool.end();
  });

  it("saves pile up as pending authors; the idle sweep turns them into one version", async () => {
    const d = await newDoc();
    await save(owner, d.id, "one");
    await save(member, d.id, "two");
    await save(owner, d.id, "three");
    expect((await pending(d.id))?.authors).toEqual([owner, member]);
    expect(await listDocumentVersions(as(owner), ws, d.id)).toEqual([]);

    await sweep();
    const [v] = await listDocumentVersions(as(member), ws, d.id);
    expect(v).toMatchObject({ kind: "auto", authorIds: [owner, member] });
    expect(await pending(d.id)).toEqual({ since: null, authors: [] });
    const full = await getDocumentVersion(as(member), ws, d.id, v?.id ?? "");
    expect(full.body.content?.[0]?.content?.[0]?.text).toBe("three");

    // Nothing changed since: a second sweep stores no duplicate.
    await db
      .update(schema.document)
      .set({ versionPendingSince: new Date() })
      .where(eq(schema.document.id, d.id));
    await sweep();
    expect(await listDocumentVersions(as(owner), ws, d.id)).toHaveLength(1);
  });

  it("long stretches of editing get a version at the next save after 30 minutes", async () => {
    const d = await newDoc();
    await save(owner, d.id, "draft");
    await db
      .update(schema.document)
      .set({ versionPendingSince: sql`now() - interval '31 minutes'` })
      .where(eq(schema.document.id, d.id));
    await save(owner, d.id, "draft, longer");
    const versions = await listDocumentVersions(as(owner), ws, d.id);
    expect(versions).toHaveLength(1);
    expect((await pending(d.id))?.since).toBeNull();
  });

  it("restore keeps the current body first and returns the old one; guests can't look", async () => {
    const d = await newDoc();
    await save(owner, d.id, "first");
    await sweep();
    const [first] = await listDocumentVersions(as(owner), ws, d.id);
    await save(owner, d.id, "second");

    const { body } = await restoreDocumentVersion(as(member), ws, d.id, first?.id ?? "");
    expect(body.content?.[0]?.content?.[0]?.text).toBe("first");
    const versions = await listDocumentVersions(as(owner), ws, d.id);
    expect(versions.map((v) => v.kind)).toEqual(["restore", "auto"]);
    expect(versions[0]?.authorIds).toEqual([owner, member]);
    const [kept] = await db
      .select()
      .from(schema.richDocVersion)
      .where(eq(schema.richDocVersion.id, versions[0]?.id ?? ""));
    expect(yStateToMarkdown(kept?.state ?? new Uint8Array()).trim()).toBe("second");

    await expect(listDocumentVersions(as(guest), ws, d.id)).rejects.toMatchObject({
      code: expect.any(String),
    });
    await expect(
      restoreDocumentVersion(as(guest), ws, d.id, first?.id ?? ""),
    ).rejects.toMatchObject({ code: expect.any(String) });
    await expect(getDocumentVersion(as(owner), ws, d.id, newId())).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("prune drops year-old versions but keeps each document's latest 50", async () => {
    const d = await newDoc();
    const state = jsonToYUpdate(text("old"));
    await db.insert(schema.richDocVersion).values(
      Array.from({ length: 55 }, (_, i) => ({
        id: newId(),
        workspaceId: ws,
        name: `document:${d.id}:body`,
        documentId: d.id,
        state,
        createdAt: new Date(Date.now() - (800 - i) * 86_400_000),
      })),
    );
    await pruneDocumentVersions(db);
    expect(await listDocumentVersions(as(owner), ws, d.id)).toHaveLength(50);
  });
});
