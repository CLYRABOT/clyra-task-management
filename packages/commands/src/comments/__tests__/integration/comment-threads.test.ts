import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createCommentReaction,
  deleteComment,
  resolveCommentThread,
  updateComment,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
});
const mentioning = (...people: Person[]) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "cc " },
        ...people.map((p) => ({ type: "mention", attrs: { id: p.id, label: p.name } })),
      ],
    },
  ],
});

describe.skipIf(!url)("Comments: threads, edits, mentions and resolving", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let owner: Person;
  let member: Person;
  let outsider: Person;
  let teamId = "";

  const anIssue = () => world.anIssue(teamId, { title: "Commented" });
  const aComment = (issueId: string, body: object, parentId: string | null = null, by = owner) =>
    createComment(by.as, world.workspaceId, {
      id: newId(),
      issueId,
      parentId,
      body: body as never,
    });
  const commentRow = async (id: string) =>
    (await db.select().from(schema.comment).where(eq(schema.comment.id, id)))[0];
  /** Sync actions about the given rows since `head`. */
  const syncedAbout = async (head: number, ids: string[]) =>
    (await world.syncedSince(head)).filter((a) => ids.includes(a.modelId));
  const eventsFor = async (topic: string, commentId: string) =>
    (
      await db
        .select()
        .from(schema.outbox)
        .where(
          and(eq(schema.outbox.topic, topic), eq(schema.outbox.workspaceId, world.workspaceId)),
        )
    ).filter((r) => (r.payload as { commentId: string }).commentId === commentId);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Talk");
    owner = world.owner;
    member = await world.aPerson("Member", "member");
    outsider = await world.anOutsider();
    teamId = (await world.aTeam("Talk", "TLK")).id;
  });
  afterAll(() => pool.end());

  describe("posting", () => {
    it("posts a comment by its author, not yet edited, with its markdown stored", async () => {
      const issue = await anIssue();
      const root = await aComment(issue.id, text("First"));
      expect(root).toMatchObject({
        issueId: issue.id,
        parentId: null,
        userId: owner.id,
        editedAt: null,
      });
      expect((await commentRow(root.id))?.bodyMarkdown).toBe("First");
    });

    it("syncs a new comment to the issue's team only", async () => {
      const issue = await anIssue();
      const head = await world.syncHead();
      const root = await aComment(issue.id, text("First"));
      const synced = await syncedAbout(head, [root.id]);
      expect(synced.map((a) => [a.action, a.syncGroups])).toEqual([["I", [`team:${teamId}`]]]);
    });

    it("keeps threads one level deep: a reply to a reply joins the root's thread", async () => {
      const issue = await anIssue();
      const root = await aComment(issue.id, text("First"));
      const reply = await aComment(issue.id, text("Reply"), root.id, member);
      const nested = await aComment(issue.id, text("Nested"), reply.id);
      expect(reply.parentId).toBe(root.id);
      expect(nested.parentId).toBe(root.id);
    });

    it("refuses a blank body", async () => {
      const issue = await anIssue();
      await expect(aComment(issue.id, text("   "))).rejects.toMatchObject({
        code: "validation",
        field: "body",
      });
    });

    it("refuses a body with content the editor doesn't allow", async () => {
      const issue = await anIssue();
      await expect(
        aComment(issue.id, { type: "doc", content: [{ type: "iframe" }] }),
      ).rejects.toMatchObject({ code: "validation", field: "body" });
    });

    it("treats a parent from another issue as missing", async () => {
      const issue = await anIssue();
      const other = await anIssue();
      const elsewhere = await aComment(other.id, text("On the other issue"));
      expect(await outcome(aComment(issue.id, text("x"), elsewhere.id))).toBe("not_found");
    });

    it("hides the issue from someone outside the workspace", async () => {
      const issue = await anIssue();
      expect(await outcome(aComment(issue.id, text("x"), null, outsider))).toBe("not_found");
    });
  });

  describe("mentions", () => {
    it("records a mentioned member for notification when the comment is posted", async () => {
      const issue = await anIssue();
      const c = await aComment(issue.id, mentioning(member));
      const [created] = await eventsFor("comment.created", c.id);
      expect(created?.payload).toMatchObject({
        issueId: issue.id,
        teamId,
        mentionedUserIds: [member.id],
      });
    });

    it("notifies nobody for a mention of yourself", async () => {
      const issue = await anIssue();
      const c = await aComment(issue.id, mentioning(owner));
      const [created] = await eventsFor("comment.created", c.id);
      expect(created?.payload).toMatchObject({ mentionedUserIds: [] });
    });

    it("on an edit, notifies the newly mentioned members, not yourself or non-members", async () => {
      // Given a comment that mentions only its author
      const issue = await anIssue();
      const c = await aComment(issue.id, mentioning(owner));
      // When the author adds a member and an outsider
      await updateComment(owner.as, world.workspaceId, c.id, {
        body: mentioning(owner, member, outsider) as never,
      });
      // Then only the member is notified
      const [updated] = await eventsFor("comment.updated", c.id);
      expect(updated?.payload).toMatchObject({ mentionedUserIds: [member.id] });
    });
  });

  describe("editing", () => {
    it("refuses an edit by anyone but the author", async () => {
      const issue = await anIssue();
      const c = await aComment(issue.id, text("Mine"));
      expect(
        await outcome(
          updateComment(member.as, world.workspaceId, c.id, { body: text("hijack") as never }),
        ),
      ).toBe("forbidden");
    });

    it("marks an edited comment and syncs only the changed body", async () => {
      const issue = await anIssue();
      const head = await world.syncHead();
      const c = await aComment(issue.id, text("Draft"));
      const edited = await updateComment(owner.as, world.workspaceId, c.id, {
        body: text("Final") as never,
      });
      expect(edited.editedAt).not.toBeNull();
      const synced = await syncedAbout(head, [c.id]);
      expect(synced.map((a) => a.action)).toEqual(["I", "U"]);
      expect(Object.keys(synced[1]?.data ?? {}).sort()).toEqual(["body", "editedAt", "updatedAt"]);
    });
  });

  describe("deleting", () => {
    it("refuses a member deleting someone else's comment", async () => {
      const issue = await anIssue();
      const c = await aComment(issue.id, text("Owner's"));
      expect(await outcome(deleteComment(member.as, world.workspaceId, c.id))).toBe("forbidden");
    });

    it("hides the comment from someone outside the workspace", async () => {
      const issue = await anIssue();
      const c = await aComment(issue.id, text("Owner's"));
      expect(await outcome(deleteComment(outsider.as, world.workspaceId, c.id))).toBe("not_found");
    });

    it("lets an admin delete a thread's first comment, removing its replies and reactions", async () => {
      // Given a member's thread with the owner's reply, which has a reaction
      const issue = await anIssue();
      const root = await aComment(issue.id, text("Root"), null, member);
      const reply = await aComment(issue.id, text("Reply"), root.id);
      const reaction = await createCommentReaction(owner.as, world.workspaceId, {
        id: newId(),
        commentId: reply.id,
        emoji: "👍",
      });
      const head = await world.syncHead();
      // When the owner (an admin) deletes the root
      await deleteComment(owner.as, world.workspaceId, root.id);
      // Then the whole thread is gone, and everyone is told about each row
      const left = await db
        .select()
        .from(schema.comment)
        .where(inArray(schema.comment.id, [root.id, reply.id]));
      expect(left).toEqual([]);
      const deleted = (await syncedAbout(head, [root.id, reply.id, reaction.id]))
        .filter((a) => a.action === "D")
        .map((a) => a.modelId)
        .sort();
      expect(deleted).toEqual([root.id, reply.id, reaction.id].sort());
    });
  });

  describe("resolving a thread", () => {
    /** A thread by the owner with one reply by the member. */
    const aThread = async () => {
      const issue = await anIssue();
      const root = await aComment(issue.id, text("Should we cache this?"));
      const reply = await aComment(issue.id, text("Probably"), root.id, member);
      return { issue, root, reply };
    };

    it("lets anyone who sees the issue resolve it from a reply, which resolves the root", async () => {
      const { root, reply } = await aThread();
      const resolved = await resolveCommentThread(member.as, world.workspaceId, reply.id, {
        resolved: true,
      });
      expect(resolved).toMatchObject({ id: root.id, resolvedById: member.id });
      expect(resolved.resolvedAt).not.toBeNull();
      expect((await commentRow(reply.id))?.resolvedAt).toBeNull();
    });

    it("hides the thread from someone outside the workspace", async () => {
      const { root } = await aThread();
      expect(
        await outcome(
          resolveCommentThread(outsider.as, world.workspaceId, root.id, { resolved: true }),
        ),
      ).toBe("not_found");
    });

    it("changes and syncs nothing when resolving a resolved thread again", async () => {
      const { root } = await aThread();
      await resolveCommentThread(member.as, world.workspaceId, root.id, { resolved: true });
      const head = await world.syncHead();
      await resolveCommentThread(owner.as, world.workspaceId, root.id, { resolved: true });
      expect(await syncedAbout(head, [root.id])).toEqual([]);
    });

    it("reopens the thread when someone replies, in the same step as the reply", async () => {
      const { issue, root } = await aThread();
      await resolveCommentThread(member.as, world.workspaceId, root.id, { resolved: true });
      const head = await world.syncHead();
      await aComment(issue.id, text("Actually, one more thing"), root.id);
      expect(await commentRow(root.id)).toMatchObject({ resolvedAt: null, resolvedById: null });
      expect((await syncedAbout(head, [root.id])).at(-1)).toMatchObject({
        action: "U",
        data: { resolvedAt: null, resolvedById: null },
      });
    });

    it("reopens the thread by hand", async () => {
      const { root } = await aThread();
      await resolveCommentThread(owner.as, world.workspaceId, root.id, { resolved: true });
      const open = await resolveCommentThread(owner.as, world.workspaceId, root.id, {
        resolved: false,
      });
      expect(open.resolvedAt).toBeNull();
    });
  });
});
