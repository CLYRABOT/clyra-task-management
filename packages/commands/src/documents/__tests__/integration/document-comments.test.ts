import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { commentThreadIds, type JSONContent, jsonToYUpdate, yStateToJSON } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createCommentReaction,
  createDocument,
  deleteComment,
  duplicateDocument,
  resolveCommentThread,
  shareDocument,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string, marks?: JSONContent["marks"]) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text: t, ...(marks && { marks }) }] }],
});

describe.skipIf(!url)("Documents: comment threads", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let other: Person;

  const anOwnersDocument = async (title = "Private") =>
    (await createDocument(world.owner.as, world.workspaceId, { id: newId(), title })).id;
  const share = (documentId: string, who: Person, role: "viewer" | "editor") =>
    shareDocument(world.owner.as, world.workspaceId, documentId, { principalId: who.id, role });
  const comment = (by: Person, documentId: string, extra: Record<string, unknown> = {}) =>
    createComment(by.as, world.workspaceId, {
      id: newId(),
      documentId,
      body: text("Looks good"),
      ...extra,
    });
  const react = (commentId: string, emoji: string) =>
    createCommentReaction(world.owner.as, world.workspaceId, { id: newId(), commentId, emoji });
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Talk");
    member = await world.aPerson("Member", "member");
    other = await world.aPerson("Other", "member");
  });
  afterAll(() => pool.end());

  it("treats a document the commenter can't open as missing", async () => {
    const d = await anOwnersDocument();
    expect(await outcome(comment(member, d))).toBe("not_found");
  });

  describe("starting a thread", () => {
    // Given a document shared with a member as viewer, who comments on "the plan"
    let d = "";
    let root: Awaited<ReturnType<typeof comment>>;
    let synced: string[] = [];

    beforeAll(async () => {
      d = await anOwnersDocument();
      await share(d, member, "viewer");
      const head = await world.syncHead();
      root = await comment(member, d, { anchorText: "the plan" });
      synced = await syncedSince(head);
    });

    it("lets a viewer comment, anchored to the text they picked", () => {
      expect(root).toMatchObject({ documentId: d, issueId: null, anchorText: "the plan" });
    });

    it("syncs the thread to everyone the document is shared with", () => {
      expect(synced[0]).toBe(`comment:I:user:${world.owner.id},user:${member.id}`);
    });

    it("makes the commenter follow the document", () => {
      expect(synced).toContain(`subscription:I:user:${member.id}`);
    });

    it("announces the new comment for the document's notifications", async () => {
      const events = await db
        .select()
        .from(schema.outbox)
        .where(
          and(
            eq(schema.outbox.topic, "comment.created"),
            eq(schema.outbox.workspaceId, world.workspaceId),
          ),
        );
      const event = events.find((e) => (e.payload as { commentId?: string }).commentId === root.id);
      expect(event?.payload).toMatchObject({ documentId: d, issueId: null, commentId: root.id });
    });

    it("keeps replies in the thread, without an anchor of their own", async () => {
      const reply = await comment(world.owner, d, { parentId: root.id, anchorText: "ignored" });
      expect(reply).toMatchObject({ parentId: root.id, anchorText: null });
    });

    it("resolves the thread from a reply", async () => {
      await react(root.id, "👍");
      const reply = await comment(world.owner, d, { parentId: root.id });
      const resolved = await resolveCommentThread(world.owner.as, world.workspaceId, reply.id, {
        resolved: true,
      });
      expect(resolved.resolvedAt).not.toBeNull();
    });
  });

  describe("threads and the people on a document", () => {
    // Given the owner's thread with a reaction on a document
    let d = "";
    let rootId = "";

    beforeAll(async () => {
      d = await anOwnersDocument("Notes");
      rootId = (await comment(world.owner, d)).id;
      await react(rootId, "🎉");
    });

    it("sends the existing threads and reactions to someone newly shared on it", async () => {
      const head = await world.syncHead();
      await share(d, other, "editor");
      const synced = await syncedSince(head);
      expect(synced).toContain(`comment:I:user:${other.id}`);
      expect(synced).toContain(`comment_reaction:I:user:${other.id}`);
    });

    it("tells everyone on the document when a thread is deleted, reactions first", async () => {
      const head = await world.syncHead();
      await deleteComment(world.owner.as, world.workspaceId, rootId);
      // Only the thread's own models: a running worker may add notifications in between.
      const synced = (await syncedSince(head)).filter((a) => a.startsWith("comment"));
      expect(synced).toEqual([
        `comment_reaction:D:user:${world.owner.id},user:${other.id}`,
        `comment:D:user:${world.owner.id},user:${other.id}`,
      ]);
    });
  });

  it("drops the comment anchors from a duplicate's body but keeps its text", async () => {
    // Given a document whose body has text anchored to a thread
    const d = await anOwnersDocument("Spec");
    const state = Buffer.from(
      jsonToYUpdate(text("anchored", [{ type: "commentThread", attrs: { threadId: newId() } }])),
    );
    await db
      .insert(schema.richDoc)
      .values({ name: `document:${d}:body`, workspaceId: world.workspaceId, state })
      .onConflictDoUpdate({ target: schema.richDoc.name, set: { state } });
    // When it is duplicated
    const copy = await duplicateDocument(world.owner.as, world.workspaceId, d, { id: newId() });
    // Then the copy's body has the text and no threads
    const [copied] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${copy.id}:body`));
    const json = yStateToJSON(copied?.state ?? new Uint8Array());
    expect(commentThreadIds(json)).toEqual([]);
    expect(JSON.stringify(json)).toContain("anchored");
  });
});
