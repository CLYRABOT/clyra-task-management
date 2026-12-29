import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProject, deleteIssue, updateIssue, updateTeam } from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Sub-issues", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let ops = "";
  let teams = 0;

  const issueRow = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
  /** A team's first status of the given type. */
  const statusOf = async (teamId: string, type: string) => {
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId));
    const state = states.find((s) => s.type === type);
    if (!state) throw new Error(`no ${type} status`);
    return state.id;
  };
  const moveTo = async (issueId: string, teamId: string, type: string) =>
    updateIssue(world.owner.as, world.workspaceId, issueId, {
      stateId: await statusOf(teamId, type),
    });
  /** A fresh team with the auto-close rules switched on. */
  const aTeamThatAutoCloses = async () => {
    teams += 1;
    const team = await world.aTeam(`Auto ${teams}`, `AUT${teams}`);
    await updateTeam(world.owner.as, world.workspaceId, team.id, {
      autoCloseParent: true,
      autoCloseChildren: true,
    });
    return team.id;
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Sub-issues");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
  });
  afterAll(() => pool.end());

  describe("the parent tree", () => {
    it("refuses making an issue a sub-issue of its own sub-issue", async () => {
      const parent = await world.anIssue(eng, { title: "Parent" });
      const child = await world.anIssue(eng, { title: "Child", parentId: parent.id });
      await expect(
        updateIssue(world.owner.as, world.workspaceId, parent.id, { parentId: child.id }),
      ).rejects.toMatchObject({ field: "parentId" });
    });

    it("lets only one of two opposite parent changes made at the same time through", async () => {
      const a = await world.anIssue(eng, { title: "ca" });
      const b = await world.anIssue(eng, { title: "cb" });
      const results = await Promise.allSettled([
        updateIssue(world.owner.as, world.workspaceId, a.id, { parentId: b.id }),
        updateIssue(world.owner.as, world.workspaceId, b.id, { parentId: a.id }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("can't be made its own parent even by writing to the database directly", async () => {
      const a = await world.anIssue(eng, { title: "self" });
      await expect(
        db.update(schema.issue).set({ parentId: a.id }).where(eq(schema.issue.id, a.id)),
      ).rejects.toThrow();
    });

    it("keeps the sub-issues of a deleted issue, without a parent", async () => {
      const parent = await world.anIssue(eng, { title: "A" });
      const child = await world.anIssue(eng, { title: "B", parentId: parent.id });
      await deleteIssue(world.owner.as, world.workspaceId, parent.id);
      expect((await issueRow(child.id))?.parentId).toBeNull();
    });
  });

  describe("inheriting the parent's project", () => {
    const aParentInAProject = async () => {
      const project = await createProject(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Inherit ${newId().slice(-6)}`,
        teamIds: [eng],
      });
      const parent = await world.anIssue(eng, { projectId: project.id });
      return { project, parent };
    };

    it("puts a sub-issue in its parent's project when none is given", async () => {
      const { project, parent } = await aParentInAProject();
      const child = await world.anIssue(eng, { parentId: parent.id });
      expect(child.projectId).toBe(project.id);
    });

    it("keeps a sub-issue out of the project when it's explicitly given none", async () => {
      const { parent } = await aParentInAProject();
      const child = await world.anIssue(eng, { parentId: parent.id, projectId: null });
      expect(child.projectId).toBeNull();
    });

    it("doesn't put a sub-issue of another team in the parent's project", async () => {
      const { parent } = await aParentInAProject();
      const child = await world.anIssue(ops, { parentId: parent.id });
      expect(child.projectId).toBeNull();
    });
  });

  describe("closing parents automatically", () => {
    it("leaves the parent alone when the team hasn't turned the rule on", async () => {
      const parent = await world.anIssue(eng);
      const child = await world.anIssue(eng, { parentId: parent.id });
      const other = await world.anIssue(ops, { parentId: parent.id });
      await moveTo(child.id, eng, "completed");
      await moveTo(other.id, ops, "completed");
      expect((await issueRow(parent.id))?.stateId).not.toBe(await statusOf(eng, "completed"));
    });

    it("keeps the parent open while a sub-issue is still open", async () => {
      const team = await aTeamThatAutoCloses();
      const parent = await world.anIssue(team);
      const canceled = await world.anIssue(team, { parentId: parent.id });
      await world.anIssue(team, { parentId: parent.id });
      await moveTo(canceled.id, team, "canceled");
      expect((await issueRow(parent.id))?.stateId).not.toBe(await statusOf(team, "completed"));
    });

    it("completes the parent when its last open sub-issue is done", async () => {
      // Given a parent with one canceled and one open sub-issue
      const team = await aTeamThatAutoCloses();
      const parent = await world.anIssue(team);
      const canceled = await world.anIssue(team, { parentId: parent.id });
      const last = await world.anIssue(team, { parentId: parent.id });
      await moveTo(canceled.id, team, "canceled");
      const head = await world.syncHead();
      // When the open one is done
      await moveTo(last.id, team, "completed");
      // Then the parent is completed too, and synced
      const row = await issueRow(parent.id);
      expect(row?.stateId).toBe(await statusOf(team, "completed"));
      expect(row?.completedAt).not.toBeNull();
      const synced = (await world.syncedSince(head)).map(
        (a) => `${a.model}:${a.action}:${a.modelId}`,
      );
      expect(synced).toContain(`issue:U:${parent.id}`);
    });

    it("records the automatic close in the parent's history as made by nobody", async () => {
      const team = await aTeamThatAutoCloses();
      const parent = await world.anIssue(team);
      const child = await world.anIssue(team, { parentId: parent.id });
      await moveTo(child.id, team, "completed");
      const history = await db
        .select()
        .from(schema.issueHistory)
        .where(eq(schema.issueHistory.issueId, parent.id));
      expect(history.some((h) => h.actorId === null && h.kind === "updated")).toBe(true);
    });

    it("leaves the parent open when every sub-issue was canceled", async () => {
      const team = await aTeamThatAutoCloses();
      const parent = await world.anIssue(team);
      const child = await world.anIssue(team, { parentId: parent.id });
      await moveTo(child.id, team, "canceled");
      expect((await issueRow(parent.id))?.stateId).not.toBe(await statusOf(team, "completed"));
    });
  });

  describe("closing sub-issues automatically", () => {
    it("cancels open sub-issues all the way down when the parent is canceled", async () => {
      // Given top > mid > leaf
      const team = await aTeamThatAutoCloses();
      const top = await world.anIssue(team);
      const mid = await world.anIssue(team, { parentId: top.id });
      const leaf = await world.anIssue(team, { parentId: mid.id });
      // When top is canceled
      await moveTo(top.id, team, "canceled");
      // Then so are mid and leaf
      const canceled = await statusOf(team, "canceled");
      expect((await issueRow(mid.id))?.stateId).toBe(canceled);
      expect((await issueRow(leaf.id))?.stateId).toBe(canceled);
    });

    it("keeps a finished sub-issue's status when the parent is canceled", async () => {
      const team = await aTeamThatAutoCloses();
      const top = await world.anIssue(team);
      const done = await world.anIssue(team, {
        parentId: top.id,
        stateId: await statusOf(team, "completed"),
      });
      await moveTo(top.id, team, "canceled");
      expect((await issueRow(done.id))?.stateId).toBe(await statusOf(team, "completed"));
    });
  });
});
