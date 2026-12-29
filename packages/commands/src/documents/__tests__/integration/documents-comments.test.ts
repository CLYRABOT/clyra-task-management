import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { commentThreadIds, type JSONContent, jsonToYUpdate, yStateToJSON } from "@clyra/richtext";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createCommentReaction,
  createDocument,
  createWorkspace,
  deleteComment,
  duplicateDocument,
  resolveCommentThread,
  shareDocument,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string, marks?: JSONContent["marks"]) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text: t, ...(marks && { marks }) }] }],
});

describe.skipIf(!url)("document comments", () => {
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
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)))
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);
  const comment = (who: string, documentId: string, extra: Record<string, unknown> = {}) =>
    createComment(as(who), ws, { id: newId(), documentId, body: text("Looks good"), ...extra });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    other = await makeUser("other");
    ws =
      (await createWorkspace(as(owner), { name: "Talk", urlKey: `tlk-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const p of [member, other])
      await db
        .insert(schema.member)
        .values({ id: newId(), workspaceId: ws, principalId: p, role: "member" });
  });
  afterAll(async () => {
    await pool.end();
  });

  it("people who can open a document comment on it; its groups get the thread", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Private" });
    await expect(comment(member, d.id)).rejects.toMatchObject({ code: "not_found" });
    await shareDocument(as(owner), ws, d.id, { principalId: member, role: "viewer" });

    const since = await head();
    const root = await comment(member, d.id, { anchorText: "the plan" });
    expect(root).toMatchObject({ documentId: d.id, issueId: null, anchorText: "the plan" });
    const acts = await actionsSince(since);
    expect(acts[0]).toBe(`comment:I:user:${owner},user:${member}`);
    // Taking part follows the document.
    expect(acts).toContain(`subscription:I:user:${member}`);

    const reply = await comment(owner, d.id, { parentId: root.id, anchorText: "ignored" });
    expect(reply).toMatchObject({ parentId: root.id, anchorText: null });
    await createCommentReaction(as(owner), ws, { id: newId(), commentId: root.id, emoji: "👍" });
    expect(
      (await resolveCommentThread(as(owner), ws, reply.id, { resolved: true })).resolvedAt,
    ).not.toBeNull();

    const [event] = await db
      .select()
      .from(schema.outbox)
      .where(and(eq(schema.outbox.topic, "comment.created"), eq(schema.outbox.workspaceId, ws)))
      .orderBy(asc(schema.outbox.createdAt));
    expect(event?.payload).toMatchObject({ documentId: d.id, issueId: null, commentId: root.id });
  });

  it("someone newly shared on a document gets its threads; removing a thread tells the groups", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Notes" });
    const root = await comment(owner, d.id);
    await createCommentReaction(as(owner), ws, { id: newId(), commentId: root.id, emoji: "🎉" });
    const since = await head();
    await shareDocument(as(owner), ws, d.id, { principalId: other, role: "editor" });
    const acts = await actionsSince(since);
    expect(acts).toContain(`comment:I:user:${other}`);
    expect(acts).toContain(`comment_reaction:I:user:${other}`);

    const before = await head();
    await deleteComment(as(owner), ws, root.id);
    expect(await actionsSince(before)).toEqual([
      `comment_reaction:D:user:${owner},user:${other}`,
      `comment:D:user:${owner},user:${other}`,
    ]);
  });

  it("a duplicate's body loses the comment anchors", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Spec" });
    const thread = newId();
    const body = text("anchored", [{ type: "commentThread", attrs: { threadId: thread } }]);
    await db
      .insert(schema.richDoc)
      .values({
        name: `document:${d.id}:body`,
        workspaceId: ws,
        state: Buffer.from(jsonToYUpdate(body)),
      })
      .onConflictDoUpdate({
        target: schema.richDoc.name,
        set: { state: Buffer.from(jsonToYUpdate(body)) },
      });
    const copy = await duplicateDocument(as(owner), ws, d.id, { id: newId() });
    const [copied] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${copy.id}:body`));
    const json = yStateToJSON(copied?.state ?? new Uint8Array());
    expect(commentThreadIds(json)).toEqual([]);
    expect(JSON.stringify(json)).toContain("anchored");
  });
});
