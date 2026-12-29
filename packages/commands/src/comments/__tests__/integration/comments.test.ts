import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createCommentReaction,
  createIssue,
  createTeam,
  createWorkspace,
  deleteComment,
  deleteCommentReaction,
  resolveCommentThread,
  updateComment,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
});
const mention = (id: string, label: string, after = "") => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "cc " },
        { type: "mention", attrs: { id, label } },
        ...(after ? [{ type: "text", text: after }] : []),
      ],
    },
  ],
});

describe.skipIf(!url)("comments", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let outsider = "";
  let ws = "";
  let team = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const issue = () =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId: team,
      title: "Commented",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
  const comment = (issueId: string, body: object, parentId: string | null = null, by = owner) =>
    createComment(as(by), ws, { id: newId(), issueId, parentId, body: body as never });
  const actionsFor = (ids: string[]) =>
    db
      .select()
      .from(schema.syncAction)
      .where(inArray(schema.syncAction.modelId, ids))
      .orderBy(asc(schema.syncAction.syncId));
  const events = (topic: string, commentId: string) =>
    db
      .select()
      .from(schema.outbox)
      .where(and(eq(schema.outbox.topic, topic), eq(schema.outbox.workspaceId, ws)))
      .then((rows) =>
        rows.filter((r) => (r.payload as { commentId: string }).commentId === commentId),
      );

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    outsider = await makeUser("outsider");
    ws =
      (await createWorkspace(as(owner), { name: "Talk", urlKey: `talk-${tag}`, logoUrl: null }))
        ?.id ?? "";
    team = (await createTeam(as(owner), ws, { name: "Talk", key: "TLK" })).id;
    // Test fixture: a plain member of the workspace (normally added through an invitation).
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: member, role: "member" });
  });
  afterAll(() => pool.end());

  it("posts, threads one level deep, and syncs to the issue's team", async () => {
    const a = await issue();
    const root = await comment(a.id, text("First"));
    expect(root).toMatchObject({ issueId: a.id, parentId: null, userId: owner, editedAt: null });
    const reply = await comment(a.id, text("Reply"), root.id, member);
    expect(reply.parentId).toBe(root.id);
    // A reply to a reply joins the same thread.
    const nested = await comment(a.id, text("Nested"), reply.id);
    expect(nested.parentId).toBe(root.id);
    const [stored] = await db.select().from(schema.comment).where(eq(schema.comment.id, root.id));
    expect(stored?.bodyMarkdown).toBe("First");
    const acts = await actionsFor([root.id]);
    expect(acts.map((x) => [x.action, x.syncGroups])).toEqual([["I", [`team:${team}`]]]);
  });

  it("refuses empty or invalid bodies, unknown parents and outsiders", async () => {
    const a = await issue();
    const b = await issue();
    await expect(comment(a.id, text("   "))).rejects.toMatchObject({
      code: "validation",
      field: "body",
    });
    await expect(
      comment(a.id, { type: "doc", content: [{ type: "iframe" }] }),
    ).rejects.toMatchObject({ code: "validation", field: "body" });
    const other = await comment(b.id, text("On b"));
    // A parent from another issue is not a parent here.
    await expect(comment(a.id, text("x"), other.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(comment(a.id, text("x"), null, outsider)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("only the author edits; edits are marked and notify newly mentioned members", async () => {
    const a = await issue();
    const c = await comment(a.id, mention(owner, "owner", " and ") as object);
    // Mentions of yourself and of non-members notify nobody.
    const [created] = await events("comment.created", c.id);
    expect(created?.payload).toMatchObject({ mentionedUserIds: [] });
    await expect(
      updateComment(as(member), ws, c.id, { body: text("hijack") as never }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const edited = await updateComment(as(owner), ws, c.id, {
      body: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "mention", attrs: { id: owner, label: "owner" } },
              { type: "mention", attrs: { id: member, label: "member" } },
              { type: "mention", attrs: { id: outsider, label: "outsider" } },
            ],
          },
        ],
      } as never,
    });
    expect(edited.editedAt).not.toBeNull();
    const [updated] = await events("comment.updated", c.id);
    expect(updated?.payload).toMatchObject({ mentionedUserIds: [member] });
    const acts = await actionsFor([c.id]);
    expect(acts.map((x) => x.action)).toEqual(["I", "U"]);
    expect(Object.keys(acts[1]?.data ?? {}).sort()).toEqual(["body", "editedAt", "updatedAt"]);
  });

  it("mentioning a member on create records them for notification", async () => {
    const a = await issue();
    const c = await comment(a.id, mention(member, "member"));
    const [created] = await events("comment.created", c.id);
    expect(created?.payload).toMatchObject({
      issueId: a.id,
      teamId: team,
      mentionedUserIds: [member],
    });
  });

  it("deleting a thread's first comment removes replies and reactions everywhere", async () => {
    const a = await issue();
    const root = await comment(a.id, text("Root"), null, member);
    const reply = await comment(a.id, text("Reply"), root.id);
    const r = await createCommentReaction(as(owner), ws, {
      id: newId(),
      commentId: reply.id,
      emoji: "👍",
    });
    // Neither a member nor an outsider can delete someone else's comment; the owner (admin) can.
    await expect(deleteComment(as(member), ws, reply.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(deleteComment(as(outsider), ws, root.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await deleteComment(as(owner), ws, root.id);
    const left = await db
      .select()
      .from(schema.comment)
      .where(inArray(schema.comment.id, [root.id, reply.id]));
    expect(left).toEqual([]);
    const acts = await actionsFor([root.id, reply.id, r.id]);
    expect(
      acts
        .filter((x) => x.action === "D")
        .map((x) => x.modelId)
        .sort(),
    ).toEqual([root.id, reply.id, r.id].sort());
  });

  it("comment reactions: one per person per emoji, removable only by their author", async () => {
    const a = await issue();
    const c = await comment(a.id, text("React to me"));
    const input = { id: newId(), commentId: c.id, emoji: "🎉" };
    const r = await createCommentReaction(as(member), ws, input);
    expect(r).toMatchObject({ issueId: a.id, commentId: c.id, userId: member });
    await expect(
      createCommentReaction(as(member), ws, { ...input, id: newId() }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      createCommentReaction(as(outsider), ws, { ...input, id: newId() }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteCommentReaction(as(owner), ws, r.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await deleteCommentReaction(as(member), ws, r.id);
    const acts = await actionsFor([r.id]);
    expect(acts.map((x) => [x.action, x.syncGroups])).toEqual([
      ["I", [`team:${team}`]],
      ["D", [`team:${team}`]],
    ]);
  });

  it("resolves a thread from any of its comments; a reply reopens it", async () => {
    const a = await issue();
    const root = await comment(a.id, text("Should we cache this?"));
    const reply = await comment(a.id, text("Probably"), root.id, member);

    // Anyone who can see the issue may resolve, from the root or a reply; it lands on the root.
    const resolved = await resolveCommentThread(as(member), ws, reply.id, { resolved: true });
    expect(resolved).toMatchObject({ id: root.id, resolvedById: member });
    expect(resolved.resolvedAt).not.toBeNull();
    const [r] = await db.select().from(schema.comment).where(eq(schema.comment.id, reply.id));
    expect(r?.resolvedAt).toBeNull();
    await expect(
      resolveCommentThread(as(outsider), ws, root.id, { resolved: true }),
    ).rejects.toMatchObject({ code: "not_found" });

    // Resolving again changes nothing and syncs nothing.
    const count = async () => (await actionsFor([root.id])).filter((x) => x.action === "U").length;
    const before = await count();
    await resolveCommentThread(as(owner), ws, root.id, { resolved: true });
    expect(await count()).toBe(before);

    // A new reply reopens it, in the same transaction as the reply.
    await comment(a.id, text("Actually, one more thing"), root.id);
    const [reopened] = await db.select().from(schema.comment).where(eq(schema.comment.id, root.id));
    expect(reopened).toMatchObject({ resolvedAt: null, resolvedById: null });
    const last = (await actionsFor([root.id])).at(-1);
    expect(last).toMatchObject({ action: "U", data: { resolvedAt: null, resolvedById: null } });

    // And it can be reopened by hand too.
    await resolveCommentThread(as(owner), ws, root.id, { resolved: true });
    const open = await resolveCommentThread(as(owner), ws, root.id, { resolved: false });
    expect(open.resolvedAt).toBeNull();
  });
});
