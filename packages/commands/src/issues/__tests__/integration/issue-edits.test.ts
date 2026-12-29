import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createLabel,
  deleteIssue,
  deleteWorkflowState,
  findIssueByIdentifier,
  setIssueLabels,
  updateIssue,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: editing and deleting", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";

  const stateNamed = async (name: string) => {
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, eng));
    const state = states.find((s) => s.name === name);
    if (!state) throw new Error(`no ${name} status`);
    return state.id;
  };
  const issueRow = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
  const aWorkspaceLabel = (name: string) =>
    createLabel(world.owner.as, world.workspaceId, {
      id: newId(),
      teamId: null,
      name: `${name} ${world.tag}`,
      color: "#111111",
    });
  /** Domain events written to the outbox for an issue, oldest first. */
  const eventsOf = (issueId: string) =>
    db
      .select({ topic: schema.outbox.topic, payload: schema.outbox.payload })
      .from(schema.outbox)
      .where(sql`${schema.outbox.payload}->>'issueId' = ${issueId}`)
      .orderBy(asc(schema.outbox.id));

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Issue edits");
    eng = (await world.aTeam("Engineering", "ENG")).id;
  });
  afterAll(() => pool.end());

  describe("editing fields", () => {
    it("syncs only the fields that changed", async () => {
      const issue = await world.anIssue(eng);
      const head = await world.syncHead();
      await updateIssue(world.owner.as, world.workspaceId, issue.id, {
        stateId: await stateNamed("Done"),
        priority: 1,
      });
      const [update] = (await world.syncedSince(head)).filter((a) => a.model === "issue");
      expect(update?.action).toBe("U");
      // Completing also stamps startedAt and completedAt, so those travel with it.
      expect(Object.keys(update?.data as object).sort()).toEqual([
        "completedAt",
        "priority",
        "startedAt",
        "stateId",
        "updatedAt",
      ]);
    });

    it("stamps when the issue was started and completed when it moves to a completed status", async () => {
      const issue = await world.anIssue(eng);
      const done = await updateIssue(world.owner.as, world.workspaceId, issue.id, {
        stateId: await stateNamed("Done"),
      });
      expect(done.completedAt).not.toBeNull();
      expect(done.startedAt).not.toBeNull();
    });
  });

  describe("setting labels", () => {
    it("writes only the labels that were removed and added", async () => {
      // Given an issue labelled L1
      const l1 = await aWorkspaceLabel("L1");
      const l2 = await aWorkspaceLabel("L2");
      const issue = await world.anIssue(eng, { labelIds: [l1.id] });
      const head = await world.syncHead();
      // When its labels become L2
      await setIssueLabels(world.owner.as, world.workspaceId, issue.id, { labelIds: [l2.id] });
      // Then L1's link is deleted and L2's inserted, plus one history entry
      const synced = await world.syncedSince(head);
      expect(
        synced
          .filter((a) => a.model === "issue_label")
          .map((a) => a.action)
          .sort(),
      ).toEqual(["D", "I"]);
      expect(await world.syncHead()).toBe(head + 3);
    });

    it("syncs nothing when the labels are set to what they already are", async () => {
      const l1 = await aWorkspaceLabel("Same");
      const issue = await world.anIssue(eng, { labelIds: [l1.id] });
      const head = await world.syncHead();
      await setIssueLabels(world.owner.as, world.workspaceId, issue.id, { labelIds: [l1.id] });
      expect(await world.syncHead()).toBe(head);
    });
  });

  describe("domain events", () => {
    it("records an event when an issue is created, edited and deleted", async () => {
      const issue = await world.anIssue(eng, { title: "Evented" });
      await updateIssue(world.owner.as, world.workspaceId, issue.id, { priority: 1 });
      await deleteIssue(world.owner.as, world.workspaceId, issue.id);
      expect(await eventsOf(issue.id)).toEqual([
        {
          topic: "issue.created",
          payload: { issueId: issue.id, teamId: eng, assigneeId: null, parentId: null },
        },
        {
          topic: "issue.updated",
          payload: { issueId: issue.id, teamId: eng, changes: { priority: { from: 0, to: 1 } } },
        },
        { topic: "issue.deleted", payload: { issueId: issue.id, teamId: eng } },
      ]);
    });

    it("records nothing for an edit that changes nothing", async () => {
      const issue = await world.anIssue(eng, { priority: 1 });
      await updateIssue(world.owner.as, world.workspaceId, issue.id, { priority: 1 });
      expect((await eventsOf(issue.id)).map((e) => e.topic)).toEqual(["issue.created"]);
    });

    it("leaves no event behind when the command is refused", async () => {
      const id = newId();
      expect(await outcome(world.anIssue(eng, { id, title: "" }))).toBe("validation");
      expect(await eventsOf(id)).toEqual([]);
    });
  });

  describe("deleting", () => {
    it("no longer finds a deleted issue by its identifier", async () => {
      const issue = await world.anIssue(eng);
      await deleteIssue(world.owner.as, world.workspaceId, issue.id);
      expect(
        await outcome(
          findIssueByIdentifier(world.owner.as, world.workspaceId, `ENG-${issue.number}`),
        ),
      ).toBe("not_found");
    });

    it("moves the issues of a deleted status to the replacement status", async () => {
      // Given an issue In Review
      const issue = await world.anIssue(eng, { stateId: await stateNamed("In Review") });
      // When In Review is deleted in favour of In Progress
      const inProgress = await stateNamed("In Progress");
      await deleteWorkflowState(world.owner.as, world.workspaceId, await stateNamed("In Review"), {
        replacementStateId: inProgress,
      });
      // Then the issue is In Progress
      expect((await issueRow(issue.id))?.stateId).toBe(inProgress);
    });
  });
});
