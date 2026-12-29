import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createComment,
  createCommentReaction,
  createIssueRelation,
  createLabel,
  createReaction,
  findIssueByIdentifier,
  updateIssue,
} from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: moving an issue to another team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let ops = "";

  // One Engineering issue with a team label, a workspace label, a reaction and a reacted-to
  // comment, moved to Operations once; each case checks one consequence of that move.
  let issue: Awaited<ReturnType<World["anIssue"]>>;
  let moved: Awaited<ReturnType<typeof updateIssue>>;
  let teamLabelId = "";
  let workspaceLabelId = "";
  /** "model:action:groups" for everything the move synced. */
  let synced: string[] = [];

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Team move");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
    const as = world.owner.as;
    const ws = world.workspaceId;

    // Given an Engineering issue with labels, a reaction and a comment with a reaction
    teamLabelId = (
      await createLabel(as, ws, { id: newId(), teamId: eng, name: "Backend", color: "#4F46E5" })
    ).id;
    workspaceLabelId = (
      await createLabel(as, ws, { id: newId(), teamId: null, name: "Bug", color: "#ef4444" })
    ).id;
    issue = await world.anIssue(eng, { labelIds: [teamLabelId, workspaceLabelId] });
    await createReaction(as, ws, { id: newId(), issueId: issue.id, emoji: "🎉" });
    const note = await createComment(as, ws, {
      id: newId(),
      issueId: issue.id,
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
      },
    });
    await createCommentReaction(as, ws, { id: newId(), commentId: note.id, emoji: "👀" });

    // When it moves to Operations
    const head = await world.syncHead();
    moved = await updateIssue(as, ws, issue.id, { teamId: ops });
    synced = (await world.syncedSince(head)).map((a) => `${a.model}:${a.action}:${a.syncGroups}`);
  });
  afterAll(() => pool.end());

  it("puts the issue in the new team, in its Todo status", async () => {
    const [opsTodo] = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, ops))
      .then((states) => states.filter((s) => s.name === "Todo"));
    expect(moved.teamId).toBe(ops);
    expect(moved.stateId).toBe(opsTodo?.id);
  });

  it("still finds the issue by its old identifier", async () => {
    const found = await findIssueByIdentifier(
      world.owner.as,
      world.workspaceId,
      `ENG-${issue.number}`,
    );
    expect(found.id).toBe(issue.id);
  });

  it("finds the issue by its new identifier, whatever the case", async () => {
    const found = await findIssueByIdentifier(
      world.owner.as,
      world.workspaceId,
      `ops-${moved.number}`,
    );
    expect(found.id).toBe(issue.id);
  });

  it("drops the old team's labels and keeps workspace labels", async () => {
    const links = await db
      .select()
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, issue.id));
    expect(links.map((l) => l.labelId)).toEqual([workspaceLabelId]);
  });

  it("removes the issue and its labels from the old team and sends them to the new one", () => {
    expect(synced).toContain(`issue:D:team:${eng}`);
    expect(synced).toContain(`issue:I:team:${ops}`);
    expect(synced).toContain(`issue_label:D:team:${eng}`);
    expect(synced).toContain(`issue_label:I:team:${ops}`);
  });

  it("sends the issue's reactions, comments and comment reactions to the new team", () => {
    expect(synced).toContain(`issue_reaction:I:team:${ops}`);
    expect(synced).toContain(`comment:I:team:${ops}`);
    expect(synced).toContain(`comment_reaction:I:team:${ops}`);
  });

  describe("with a relation", () => {
    it("re-sends the relation to every team that sees either side, after the moved issue", async () => {
      // Given two related Engineering issues
      const a = await world.anIssue(eng, { title: "move-a" });
      const b = await world.anIssue(eng, { title: "move-b" });
      const relation = await createIssueRelation(world.owner.as, world.workspaceId, {
        id: newId(),
        issueId: a.id,
        relatedIssueId: b.id,
        type: "related",
      });
      // When one of them moves to Operations
      const head = await world.syncHead();
      await updateIssue(world.owner.as, world.workspaceId, a.id, { teamId: ops });
      // Then the old row goes, the moved row arrives, and only then its relation
      const actions = await world.syncedSince(head);
      const order = actions.map((x) => `${x.model}:${x.action}`);
      expect(order.indexOf("issue:D")).toBeLessThan(order.indexOf("issue:I"));
      expect(order.indexOf("issue:I")).toBeLessThan(order.indexOf("issue_relation:I"));
      const resent = actions.find((x) => x.model === "issue_relation" && x.modelId === relation.id);
      expect(new Set(resent?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));
    });
  });
});
