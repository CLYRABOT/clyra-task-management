import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createLabel,
  findIssueByIdentifier,
  getTeamIssueMove,
  runTeamIssueMove,
  startTeamIssueMove,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: moving all of a team's issues to another team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let from = "";
  let to = "";

  const aTeamLabel = (teamId: string, name: string) =>
    createLabel(world.owner.as, world.workspaceId, { id: newId(), teamId, name, color: "#e5484d" });
  const startMove = (fromTeamId: string, toTeamId: string) =>
    startTeamIssueMove(world.owner.as, world.workspaceId, fromTeamId, { toTeamId });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Move");
    from = (await world.aTeam("Old", "OLD")).id;
    to = (await world.aTeam("New", "NEW")).id;
  });
  afterAll(() => pool.end());

  it("refuses moving a team's issues to the same team", async () => {
    expect(await outcome(startMove(from, from))).toBe("validation");
  });

  it("refuses moving a team with no issues", async () => {
    expect(await outcome(startMove(from, to))).toBe("validation");
  });

  describe("moving OLD's two issues to NEW", () => {
    let firstId = "";
    const theirs = { bug: "" };
    let started: Awaited<ReturnType<typeof startTeamIssueMove>>;
    let secondStart = "";

    beforeAll(async () => {
      // Given OLD-1 labelled "Bug" and "Only here", and OLD-2; NEW has its own "bug" label
      const bug = await aTeamLabel(from, "Bug");
      theirs.bug = (await aTeamLabel(to, "bug")).id;
      const lonely = await aTeamLabel(from, "Only here");
      firstId = (await world.anIssue(from, { title: "First", labelIds: [bug.id, lonely.id] })).id;
      await world.anIssue(from, { title: "Second" });
      // When the move starts, someone tries to start it again, and the job runs
      started = await startMove(from, to);
      secondStart = await outcome(startMove(from, to));
      await runTeamIssueMove(db, started.id);
    });

    it("starts a running move that counts the issues", () => {
      expect(started).toMatchObject({ status: "running", total: 2, moved: 0 });
    });

    it("refuses a second move while one is running", () => {
      expect(secondStart).toBe("conflict");
    });

    it("finishes with every issue moved", async () => {
      expect(await getTeamIssueMove(world.owner.as, world.workspaceId, started.id)).toMatchObject({
        status: "done",
        moved: 2,
        failed: 0,
      });
      const left = await db.select().from(schema.issue).where(eq(schema.issue.teamId, from));
      expect(left).toHaveLength(0);
    });

    it("keeps the old identifier opening the issue", async () => {
      const found = await findIssueByIdentifier(world.owner.as, world.workspaceId, "OLD-1");
      expect(found.id).toBe(firstId);
    });

    it("swaps labels for the new team's labels of the same name and drops the rest", async () => {
      const onIssue = await db
        .select({ labelId: schema.issueLabel.labelId })
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, firstId));
      expect(onIssue.map((l) => l.labelId)).toEqual([theirs.bug]);
    });

    it("changes nothing when the job runs again (a retry)", async () => {
      await runTeamIssueMove(db, started.id);
      expect((await getTeamIssueMove(world.owner.as, world.workspaceId, started.id)).moved).toBe(2);
    });
  });

  it("counts each issue once when two runs of the same move overlap", async () => {
    // Given a team with three issues and a started move (a retry or a second worker runs it too)
    const a = (await world.aTeam("Twice", "TWC")).id;
    const b = (await world.aTeam("Twice target", "TWT")).id;
    for (const title of ["One", "Two", "Three"]) await world.anIssue(a, { title });
    const move = await startMove(a, b);
    // When two runs go at once
    await Promise.all([runTeamIssueMove(db, move.id, 1), runTeamIssueMove(db, move.id, 1)]);
    // Then the move reports three moved issues out of three
    expect(await getTeamIssueMove(world.owner.as, world.workspaceId, move.id)).toMatchObject({
      status: "done",
      total: 3,
      moved: 3,
      failed: 0,
    });
  });

  it("leaves issues created after the move started in their team", async () => {
    // Given a move started with one issue in the team
    const a = (await world.aTeam("Late", "LTE")).id;
    const b = (await world.aTeam("Late target", "LTT")).id;
    await world.anIssue(a, { title: "Before" });
    const move = await startMove(a, b);
    // When an issue is created before the job runs
    const late = await world.anIssue(a, { title: "After" });
    await runTeamIssueMove(db, move.id);
    // Then only the first issue moved
    const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, late.id));
    expect(row?.teamId).toBe(a);
    expect(await getTeamIssueMove(world.owner.as, world.workspaceId, move.id)).toMatchObject({
      total: 1,
      moved: 1,
    });
  });
});
