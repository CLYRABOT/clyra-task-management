import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkflowState, deleteWorkflowState, updateWorkflowState } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workflow: a team's statuses", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let keys = 0;

  /** A new team with the default workflow: Backlog, Todo, In Progress, In Review, Done, Canceled. */
  const aTeam = async () => (await world.aTeam("Flow", `FL${++keys}`)).id;
  const statuses = (teamId: string) =>
    db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId))
      .orderBy(asc(schema.workflowState.position));
  const statusNamed = async (teamId: string, name: string) => {
    const found = (await statuses(teamId)).find((s) => s.name === name);
    if (!found) throw new Error(`no status ${name}`);
    return found.id;
  };
  const addStatus = (teamId: string, name: string, type: string) =>
    createWorkflowState(world.owner.as, world.workspaceId, {
      id: newId(),
      teamId,
      name,
      type: type as never,
      color: "#22c55e",
    });
  const remove = (stateId: string, replacementStateId: string) =>
    deleteWorkflowState(world.owner.as, world.workspaceId, stateId, { replacementStateId });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Statuses");
  });
  afterAll(() => pool.end());

  describe("creating a status", () => {
    it("refuses a triage status until triage exists (IS6)", async () => {
      expect(await outcome(addStatus(await aTeam(), "Inbox", "triage"))).toBe("validation");
    });

    it("adds a status of any other kind at the end of the team's order", async () => {
      const teamId = await aTeam();
      await addStatus(teamId, "QA", "started");
      expect((await statuses(teamId)).at(-1)?.name).toBe("QA");
    });
  });

  describe("deleting a status (IS7)", () => {
    it("refuses deleting the last status of its kind", async () => {
      // Given a team whose only completed status is Done
      const teamId = await aTeam();
      const done = await statusNamed(teamId, "Done");
      // When Done is deleted in favour of Canceled
      const deleting = remove(done, await statusNamed(teamId, "Canceled"));
      // Then it's refused, and Done is still there
      expect(await outcome(deleting)).toBe("validation");
      expect((await statuses(teamId)).map((s) => s.name)).toContain("Done");
    });

    it("deletes one of two statuses of the same kind", async () => {
      const teamId = await aTeam();
      const review = await statusNamed(teamId, "In Review");
      expect(await outcome(remove(review, await statusNamed(teamId, "In Progress")))).toBe("ok");
    });

    it("moves its issues the way a person would, with dates and history", async () => {
      // Given an issue In Review, and a second completed status, Shipped
      const teamId = await aTeam();
      const issue = await world.anIssue(teamId, {
        stateId: await statusNamed(teamId, "In Review"),
      });
      const shipped = (await addStatus(teamId, "Shipped", "completed")).id;
      // When In Review is deleted in favour of Shipped
      await remove(await statusNamed(teamId, "In Review"), shipped);
      // Then the issue is Shipped, counts as completed, and the change is in its history
      const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, issue.id));
      expect(row?.stateId).toBe(shipped);
      expect(row?.completedAt).not.toBeNull();
      const history = await db
        .select({ changes: schema.issueHistory.changes })
        .from(schema.issueHistory)
        .where(and(eq(schema.issueHistory.issueId, issue.id)));
      expect(history.some((h) => JSON.stringify(h.changes).includes(shipped))).toBe(true);
    });
  });

  describe("ordering statuses (IS8)", () => {
    it("moves a status to the given place and keeps every position distinct", async () => {
      // Given the default workflow
      const teamId = await aTeam();
      // When Canceled is moved to the front
      await updateWorkflowState(
        world.owner.as,
        world.workspaceId,
        await statusNamed(teamId, "Canceled"),
        {
          position: 0,
        },
      );
      // Then it comes first, the rest keep their order, and positions run 0…5
      const after = await statuses(teamId);
      expect(after.map((s) => s.name)).toEqual([
        "Canceled",
        "Backlog",
        "Todo",
        "In Progress",
        "In Review",
        "Done",
      ]);
      expect(after.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it("puts a status last when the position is past the end", async () => {
      const teamId = await aTeam();
      await updateWorkflowState(
        world.owner.as,
        world.workspaceId,
        await statusNamed(teamId, "Backlog"),
        {
          position: 999,
        },
      );
      expect((await statuses(teamId)).map((s) => [s.name, s.position]).at(-1)).toEqual([
        "Backlog",
        5,
      ]);
    });

    it("refuses a negative position", async () => {
      const teamId = await aTeam();
      const moving = updateWorkflowState(
        world.owner.as,
        world.workspaceId,
        await statusNamed(teamId, "Todo"),
        { position: -1 },
      );
      expect(await outcome(moving)).toBe("validation");
    });
  });
});
