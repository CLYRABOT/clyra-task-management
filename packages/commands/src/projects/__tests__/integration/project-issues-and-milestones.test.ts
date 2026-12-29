import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createMilestone,
  deleteMilestone,
  updateIssue,
  updateMilestone,
  updateProject,
} from "../../../index.ts";
import { outcome } from "../../../testing/index.ts";
import { aPlanningWorld, type PlanningWorld } from "./project-world.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Projects: issues and milestones", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let w: PlanningWorld;

  beforeAll(async () => {
    await runMigrations(url);
    w = await aPlanningWorld(db);
  });
  afterAll(() => pool.end());

  /** An Engineering project with a Beta milestone, and that milestone's id. */
  async function aProjectWithBeta() {
    const project = await w.aProject({ milestones: [{ id: newId(), name: "Beta" }] });
    const [beta] = await db
      .select()
      .from(schema.projectMilestone)
      .where(eq(schema.projectMilestone.projectId, project.id));
    return { project, betaId: beta?.id ?? "" };
  }

  const aMilestone = (projectId: string, name: string, by = w.member, id = newId()) =>
    createMilestone(by.as, w.ws, { id, projectId, name });

  describe("issues in a project", () => {
    it("lets an issue join a project shared with its team, at one of its milestones", async () => {
      const { project, betaId } = await aProjectWithBeta();
      const issue = await w.anEngIssue({ projectId: project.id, milestoneId: betaId });
      expect(issue).toMatchObject({ projectId: project.id, milestoneId: betaId });
    });

    it("refuses a project that isn't shared with the issue's team", async () => {
      const opsOnly = await w.aProject({ teamIds: [w.ops] });
      await expect(w.anEngIssue({ projectId: opsOnly.id })).rejects.toMatchObject({
        field: "projectId",
      });
    });

    it("refuses a milestone of another project", async () => {
      const { betaId } = await aProjectWithBeta();
      const other = await w.aProject();
      await expect(
        w.anEngIssue({ projectId: other.id, milestoneId: betaId }),
      ).rejects.toMatchObject({ field: "milestoneId" });
    });

    it("refuses a milestone without its project", async () => {
      const { betaId } = await aProjectWithBeta();
      await expect(w.anEngIssue({ milestoneId: betaId })).rejects.toMatchObject({
        field: "milestoneId",
      });
    });

    it("clears the milestone when the issue moves to another project", async () => {
      const { project, betaId } = await aProjectWithBeta();
      const other = await w.aProject();
      const issue = await w.anEngIssue({ projectId: project.id, milestoneId: betaId });
      const moved = await updateIssue(w.owner.as, w.ws, issue.id, { projectId: other.id });
      expect(moved).toMatchObject({ projectId: other.id, milestoneId: null });
    });

    it("takes the issue out of the project when it moves to a team the project isn't shared with", async () => {
      const project = await w.aProject();
      const issue = await w.anEngIssue({ projectId: project.id });
      const away = await updateIssue(w.owner.as, w.ws, issue.id, { teamId: w.ops });
      expect(away.projectId).toBeNull();
    });

    it("won't remove a team from a project while it has issues there", async () => {
      // Given an Engineering issue in an Engineering project
      const project = await w.aProject();
      const issue = await w.anEngIssue({ projectId: project.id });
      const moveToOps = () => updateProject(w.owner.as, w.ws, project.id, { teamIds: [w.ops] });
      // Then Engineering can't be dropped
      expect(await outcome(moveToOps())).toBe("conflict");
      // Until the issue leaves the project
      await updateIssue(w.owner.as, w.ws, issue.id, { projectId: null });
      expect(await outcome(moveToOps())).toBe("ok");
    });
  });

  describe("milestones", () => {
    it("adds a new milestone after the existing ones", async () => {
      const project = await w.aProject();
      const alpha = await aMilestone(project.id, "Alpha");
      const beta = await aMilestone(project.id, "Beta");
      expect(beta.sortOrder).toBeGreaterThan(alpha.sortOrder);
    });

    it("lets members rename one and stores a month target as the month's first day", async () => {
      const project = await w.aProject();
      const alpha = await aMilestone(project.id, "Alpha");
      const renamed = await updateMilestone(w.member.as, w.ws, alpha.id, {
        name: "Alpha 1",
        targetDate: { date: "2027-05-17", resolution: "month" },
      });
      expect(renamed).toMatchObject({ name: "Alpha 1", targetDate: "2027-05-01" });
    });

    it("refuses guests", async () => {
      const project = await w.aProject();
      expect(await outcome(aMilestone(project.id, "G", w.guest))).toBe("forbidden");
    });

    it("refuses a milestone id that is already used", async () => {
      const project = await w.aProject();
      const alpha = await aMilestone(project.id, "Alpha");
      expect(await outcome(aMilestone(project.id, "Again", w.member, alpha.id))).toBe("conflict");
    });

    it("deleting a milestone keeps its issues in the project, without a milestone", async () => {
      // Given an issue at the Alpha milestone
      const project = await w.aProject();
      const alpha = await aMilestone(project.id, "Alpha");
      const issue = await w.anEngIssue({ projectId: project.id, milestoneId: alpha.id });
      // When Alpha is deleted
      const head = await w.world.syncHead();
      await deleteMilestone(w.member.as, w.ws, alpha.id);
      // Then the issue stays in the project, and clients get the issue change before the delete
      const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, issue.id));
      expect(row).toMatchObject({ projectId: project.id, milestoneId: null });
      expect(await w.syncedKinds(head)).toEqual(["issue:U", "project_milestone:D"]);
    });
  });
});
