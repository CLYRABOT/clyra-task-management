import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createComment, createCommentReaction, deleteCommentReaction } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Comments: reactions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let outsider: Person;
  let teamId = "";

  /** A comment by the owner on a fresh issue. */
  const aComment = async () => {
    const issue = await world.anIssue(teamId, { title: "Commented" });
    const comment = await createComment(world.owner.as, world.workspaceId, {
      id: newId(),
      issueId: issue.id,
      parentId: null,
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "React to me" }] }],
      } as never,
    });
    return { issue, comment };
  };
  const react = (by: Person, commentId: string, emoji = "🎉") =>
    createCommentReaction(by.as, world.workspaceId, { id: newId(), commentId, emoji });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Talk");
    member = await world.aPerson("Member", "member");
    outsider = await world.anOutsider();
    teamId = (await world.aTeam("Talk", "TLK")).id;
  });
  afterAll(() => pool.end());

  it("records who reacted, on which comment of which issue", async () => {
    const { issue, comment } = await aComment();
    const reaction = await react(member, comment.id);
    expect(reaction).toMatchObject({ issueId: issue.id, commentId: comment.id, userId: member.id });
  });

  it("allows one reaction per person per emoji", async () => {
    const { comment } = await aComment();
    await react(member, comment.id);
    expect(await outcome(react(member, comment.id))).toBe("conflict");
  });

  it("hides the comment from someone outside the workspace", async () => {
    const { comment } = await aComment();
    expect(await outcome(react(outsider, comment.id))).toBe("not_found");
  });

  it("lets only its author remove a reaction, not even an admin", async () => {
    const { comment } = await aComment();
    const reaction = await react(member, comment.id);
    expect(
      await outcome(deleteCommentReaction(world.owner.as, world.workspaceId, reaction.id)),
    ).toBe("not_found");
    expect(await outcome(deleteCommentReaction(member.as, world.workspaceId, reaction.id))).toBe(
      "ok",
    );
  });

  it("syncs adding and removing a reaction to the issue's team", async () => {
    const { comment } = await aComment();
    const head = await world.syncHead();
    const reaction = await react(member, comment.id);
    await deleteCommentReaction(member.as, world.workspaceId, reaction.id);
    const synced = (await world.syncedSince(head)).filter((a) => a.modelId === reaction.id);
    expect(synced.map((a) => [a.action, a.syncGroups])).toEqual([
      ["I", [`team:${teamId}`]],
      ["D", [`team:${teamId}`]],
    ]);
  });
});
