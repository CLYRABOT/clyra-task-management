import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createMilestone,
  createProjectDependency,
  deleteMilestone,
  deleteProjectDependency,
  updateMilestone,
  updateProject,
} from "../../../index.ts";
import { aPlanningWorld, type PlanningWorld } from "./project-world.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Projects: history", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let w: PlanningWorld;
  let projectId = "";
  let otherId = "";

  const historyOf = (id: string) =>
    db
      .select()
      .from(schema.projectHistory)
      .where(eq(schema.projectHistory.projectId, id))
      .orderBy(asc(schema.projectHistory.createdAt), asc(schema.projectHistory.id));

  beforeAll(async () => {
    await runMigrations(url);
    w = await aPlanningWorld(db);
    // Given a project that goes through property, milestone and dependency changes
    const other = await w.aProject();
    const project = await w.aProject();
    otherId = other.id;
    projectId = project.id;
    const { owner, ws } = w;
    await updateProject(owner.as, ws, project.id, {
      priority: 1,
      leadId: w.member.id,
      targetDate: { date: "2027-06-01", resolution: "month" },
    });
    // Saving the same value again
    await updateProject(owner.as, ws, project.id, { priority: 1 });
    const milestone = await createMilestone(owner.as, ws, {
      id: newId(),
      projectId: project.id,
      name: "A",
    });
    // Reordering, then renaming
    await updateMilestone(owner.as, ws, milestone.id, { sortOrder: 5 });
    await updateMilestone(owner.as, ws, milestone.id, { name: "B" });
    await deleteMilestone(owner.as, ws, milestone.id);
    const dependency = await createProjectDependency(owner.as, ws, {
      id: newId(),
      projectId: project.id,
      blockedById: other.id,
    });
    await deleteProjectDependency(owner.as, ws, dependency.id);
  });
  afterAll(() => pool.end());

  it("records each change once, in order; saving the same values or reordering adds nothing", async () => {
    expect((await historyOf(projectId)).map((r) => r.kind)).toEqual([
      "created",
      "updated",
      "milestone_created",
      "milestone_updated",
      "milestone_deleted",
      "dependency_added",
      "dependency_removed",
    ]);
  });

  it("records what each changed property was before and after", async () => {
    const updated = (await historyOf(projectId)).find((r) => r.kind === "updated");
    expect(updated?.changes).toEqual({
      priority: { from: 0, to: 1 },
      leadId: { from: null, to: w.member.id },
      targetDate: { from: null, to: { date: "2027-06-01", resolution: "month" } },
    });
  });

  it("records a milestone rename", async () => {
    const renamed = (await historyOf(projectId)).find((r) => r.kind === "milestone_updated");
    expect(renamed?.changes).toMatchObject({ name: { from: "A", to: "B" } });
  });

  it("records a blocker given at creation on both projects", async () => {
    // When a project is created already blocked by another
    const blocked = await w.aProject({ blockedByIds: [otherId] });
    // Then it records its blocker, and the blocker records each project it blocks
    const blockedChanges = (await historyOf(blocked.id)).map((r) => r.changes);
    expect(blockedChanges).toContainEqual({ blockedById: { from: null, to: otherId } });
    const otherChanges = (await historyOf(otherId)).map((r) => r.changes);
    expect(otherChanges).toContainEqual({ blockingId: { from: null, to: projectId } });
    expect(otherChanges).toContainEqual({ blockingId: { from: null, to: blocked.id } });
  });
});
