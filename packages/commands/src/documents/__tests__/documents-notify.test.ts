import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyDocumentSnapshot,
  createDocument,
  createWorkspace,
  listDocumentSubscribers,
  saveRichDoc,
  setDocumentSubscriber,
  shareDocument,
} from "../../index.ts";
import { changedChars } from "../../rich-docs/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe("changedChars", () => {
  it("counts what differs once the common start and end are gone", () => {
    expect(changedChars("hello world", "hello world")).toBe(0);
    expect(changedChars("hello world", "hello brave world")).toBe(6);
    expect(changedChars("abc", "")).toBe(3);
    expect(changedChars("aaa", "aaaa")).toBe(1);
  });
});

describe.skipIf(!url)("document subscriptions and notifications", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let other = "";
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
  const events = async (topic: string, documentId: string) =>
    (
      await db
        .select()
        .from(schema.outbox)
        .where(and(eq(schema.outbox.topic, topic), eq(schema.outbox.workspaceId, ws)))
    ).filter((r) => (r.payload as { documentId?: string }).documentId === documentId);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    other = await makeUser("other");
    ws =
      (await createWorkspace(as(owner), { name: "Notify", urlKey: `dn-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const p of [member, other])
      await db
        .insert(schema.member)
        .values({ id: newId(), workspaceId: ws, principalId: p, role: "member" });
  });
  afterAll(async () => {
    await pool.end();
  });

  it("subscribes the creator, and teammates who can open the document", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Spec" });
    expect(await listDocumentSubscribers(as(owner), ws, d.id)).toEqual([owner]);
    // Not shared with them yet: they can't follow it.
    await expect(
      setDocumentSubscriber(as(owner), ws, d.id, { userId: member, subscribed: true }),
    ).rejects.toMatchObject({ code: "validation" });
    await shareDocument(as(owner), ws, d.id, { principalId: member, role: "viewer" });
    await setDocumentSubscriber(as(owner), ws, d.id, { userId: member, subscribed: true });
    expect((await listDocumentSubscribers(as(member), ws, d.id)).sort()).toEqual(
      [owner, member].sort(),
    );
    await setDocumentSubscriber(as(member), ws, d.id, { userId: owner, subscribed: false });
    expect(await listDocumentSubscribers(as(owner), ws, d.id)).toEqual([member]);
    // Sharing tells the person added.
    expect(await events("document.shared", d.id)).toHaveLength(1);
  });

  it("emits a change once edits add up, at most once per window", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Notes" });
    await applyDocumentSnapshot(as(owner), ws, d.id, "short");
    expect(await events("document.changed", d.id)).toHaveLength(0);
    await applyDocumentSnapshot(as(owner), ws, d.id, `short ${"x".repeat(250)}`);
    expect(await events("document.changed", d.id)).toHaveLength(1);
    // Another big edit right away stays quiet; it's counted for later.
    await applyDocumentSnapshot(as(owner), ws, d.id, `short ${"y".repeat(300)}`);
    expect(await events("document.changed", d.id)).toHaveLength(1);
    const [row] = await db.select().from(schema.document).where(eq(schema.document.id, d.id));
    expect(row?.changeChars).toBeGreaterThan(200);
  });

  it("subscribes people mentioned in a document body who can open it", async () => {
    const d = await createDocument(as(owner), ws, {
      id: newId(),
      title: "Wide",
      place: { container: "workspace" },
    });
    const body = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "cc " },
            { type: "mention", attrs: { id: member, label: "member" } },
          ],
        },
      ],
    };
    await saveRichDoc(as(owner), {
      name: `document:${d.id}:body`,
      workspaceId: ws,
      state: jsonToYUpdate(body),
    });
    expect(await listDocumentSubscribers(as(owner), ws, d.id)).toContain(member);
    const [saved] = await events("richdoc.saved", d.id);
    expect(
      (saved?.payload as { mentionedUserIds?: string[] } | undefined)?.mentionedUserIds,
    ).toEqual([member]);
  });
});
