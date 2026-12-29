import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveIssue,
  createComment,
  createCommentReaction,
  createIssueRelation,
  createLabel,
  createReaction,
  deleteComment,
  deleteCommentReaction,
  deleteReaction,
  findIssueByIdentifier,
  resolveCommentThread,
  setIssueLabels,
  unarchiveIssue,
  updateComment,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

const text = (t: string) =>
  ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
  }) as never;

describe.skipIf(!url)(
  "Team archive: an archived issue changes only by being restored (IS4)",
  () => {
    const { db, pool } = createDb(url || "postgres://unused");
    let world: World;
    let teamId = "";

    /**
     * An issue with a label available, a comment, an issue reaction and a comment reaction, all
     * made before it was archived.
     */
    async function anArchivedIssue() {
      const as = world.owner.as;
      const ws = world.workspaceId;
      const issue = await world.anIssue(teamId, { title: "Shelved" });
      const label = await createLabel(as, ws, {
        id: newId(),
        teamId,
        name: `L${newId()}`,
        color: "#e5484d",
      });
      const comment = await createComment(as, ws, {
        id: newId(),
        issueId: issue.id,
        body: text("Hi"),
      });
      const reaction = await createReaction(as, ws, {
        id: newId(),
        issueId: issue.id,
        emoji: "👍",
      });
      const commentReaction = await createCommentReaction(as, ws, {
        id: newId(),
        commentId: comment.id,
        emoji: "👍",
      });
      await archiveIssue(as, ws, issue.id);
      return { issue, label, comment, reaction, commentReaction };
    }

    beforeAll(async () => {
      await runMigrations(url);
      world = await aWorld(db, "ReadOnly");
      teamId = (await world.aTeam("Eng", "ENG")).id;
    });
    afterAll(() => pool.end());

    it("refuses changing its labels", async () => {
      const { issue, label } = await anArchivedIssue();
      const labelling = setIssueLabels(world.owner.as, world.workspaceId, issue.id, {
        labelIds: [label.id],
      });
      expect(await outcome(labelling)).toBe("conflict");
    });

    it("refuses linking it to another issue, from either side", async () => {
      const { issue } = await anArchivedIssue();
      const live = await world.anIssue(teamId, { title: "Live" });
      const link = (issueId: string, relatedIssueId: string) =>
        createIssueRelation(world.owner.as, world.workspaceId, {
          id: newId(),
          issueId,
          relatedIssueId,
          type: "related",
        });
      expect(await outcome(link(issue.id, live.id))).toBe("conflict");
      expect(await outcome(link(live.id, issue.id))).toBe("conflict");
    });

    it("refuses editing, resolving or deleting its comments", async () => {
      const { comment } = await anArchivedIssue();
      const as = world.owner.as;
      const ws = world.workspaceId;
      expect(await outcome(updateComment(as, ws, comment.id, { body: text("Edited") }))).toBe(
        "conflict",
      );
      expect(await outcome(resolveCommentThread(as, ws, comment.id, { resolved: true }))).toBe(
        "conflict",
      );
      expect(await outcome(deleteComment(as, ws, comment.id))).toBe("conflict");
    });

    it("refuses adding or removing reactions on it or its comments", async () => {
      const { issue, comment, reaction, commentReaction } = await anArchivedIssue();
      const as = world.owner.as;
      const ws = world.workspaceId;
      const react = createReaction(as, ws, { id: newId(), issueId: issue.id, emoji: "🎉" });
      const reactToComment = createCommentReaction(as, ws, {
        id: newId(),
        commentId: comment.id,
        emoji: "🎉",
      });
      expect(await outcome(react)).toBe("conflict");
      expect(await outcome(reactToComment)).toBe("conflict");
      expect(await outcome(deleteReaction(as, ws, reaction.id))).toBe("conflict");
      expect(await outcome(deleteCommentReaction(as, ws, commentReaction.id))).toBe("conflict");
    });

    it("still opens from its identifier, marked archived, so a link to it can offer Restore (IS12)", async () => {
      const { issue } = await anArchivedIssue();
      const found = await findIssueByIdentifier(
        world.owner.as,
        world.workspaceId,
        `ENG-${issue.number}`,
      );
      expect(found.id).toBe(issue.id);
      expect(found.archivedAt).toEqual(expect.any(String));
    });

    it("accepts all of these again once it is restored", async () => {
      // Given an archived issue that is restored
      const { issue, label, comment, reaction } = await anArchivedIssue();
      const as = world.owner.as;
      const ws = world.workspaceId;
      await unarchiveIssue(as, ws, issue.id);
      // Then it can be labelled, commented on and reacted to as before
      expect(await outcome(setIssueLabels(as, ws, issue.id, { labelIds: [label.id] }))).toBe("ok");
      expect(await outcome(updateComment(as, ws, comment.id, { body: text("Back") }))).toBe("ok");
      expect(await outcome(deleteReaction(as, ws, reaction.id))).toBe("ok");
    });
  },
);
