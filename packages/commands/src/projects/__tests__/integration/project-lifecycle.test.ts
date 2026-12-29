import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createProjectDependency,
  createProjectLabel,
  deleteProject,
  richDocAccess,
  updateIssue,
  updateProject,
} from "../../../index.ts";
import { outcome } from "../../../testing/index.ts";
import { aPlanningWorld, doc, type PlanningWorld } from "./project-world.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Projects: creating, editing and deleting", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let w: PlanningWorld;

  beforeAll(async () => {
    await runMigrations(url);
    w = await aPlanningWorld(db);
  });
  afterAll(() => pool.end());

  describe("a new project", () => {
    let project: Awaited<ReturnType<PlanningWorld["aProject"]>>;
    let labelId = "";
    let synced: string[] = [];

    beforeAll(async () => {
      // Given a project label and a project that will block the new one
      const blocker = await w.aProject();
      labelId = (
        await createProjectLabel(w.owner.as, w.ws, {
          id: newId(),
          name: `Q${w.world.tag}`,
          color: "#22C55E",
        })
      ).id;
      const head = await w.world.syncHead();
      // When the owner creates a started project on Operations and Engineering
      project = await w.aProject({
        teamIds: [w.ops, w.eng],
        leadId: w.member.id,
        memberIds: [w.member.id, w.owner.id],
        labelIds: [labelId],
        status: "started",
        targetDate: { date: "2027-11-14", resolution: "quarter" },
        description: doc("Ship the thing"),
        milestones: [
          { id: newId(), name: "Beta" },
          { id: newId(), name: "GA" },
        ],
        blockedByIds: [blocker.id],
      });
      // The creator and lead are subscribed too (subscriptions tests); here only the rows count.
      synced = (await w.syncedSummary(head)).filter((a) => !a.startsWith("subscription:"));
    });

    it("keeps its teams, lead, members, labels and creator", () => {
      expect(project).toMatchObject({
        teamIds: [w.eng, w.ops].sort(),
        memberIds: [w.member.id, w.owner.id].sort(),
        labelIds: [labelId],
        leadId: w.member.id,
        creatorId: w.owner.id,
      });
    });

    it("records when a project created as started was started", () => {
      expect(project.status).toBe("started");
      expect(project.startedAt).not.toBeNull();
    });

    it("stores a quarter target date as the first day of that quarter", () => {
      expect(project).toMatchObject({ targetDate: "2027-10-01", targetDateResolution: "quarter" });
    });

    it("seeds the collaborative description from the given text", async () => {
      expect(project.description).toBe("Ship the thing");
      const [docRow] = await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, `project:${project.id}:description`));
      expect(docRow?.state.byteLength).toBeGreaterThan(0);
    });

    it("syncs the project, its milestones and its dependency to every team it is shared with", () => {
      const both = [`team:${w.eng}`, `team:${w.ops}`].sort().join(",");
      expect(synced).toEqual([
        `project:I:${both}`,
        `project_milestone:I:${both}`,
        `project_milestone:I:${both}`,
        `project_dependency:I:${both}`,
      ]);
    });

    it("lets team members edit its description, guests only read it, and outsiders not see it", async () => {
      const target = { kind: "project" as const, id: project.id };
      expect(await richDocAccess(db, w.member.id, target)).toEqual({
        workspaceId: w.ws,
        canWrite: true,
      });
      expect(await richDocAccess(db, w.guest.id, target)).toEqual({
        workspaceId: w.ws,
        canWrite: false,
      });
      expect(await richDocAccess(db, w.outsider.id, target)).toBeNull();
    });
  });

  describe("who may create a project, and with what", () => {
    it("refuses a name another project has, ignoring case", async () => {
      const taken = await w.aProject();
      await expect(w.aProject({ name: taken.name.toUpperCase() })).rejects.toMatchObject({
        code: "conflict",
        field: "name",
      });
    });

    it("needs at least one team", async () => {
      expect(await outcome(w.aProject({ teamIds: [] }))).toBe("validation");
    });

    it("refuses an unknown team", async () => {
      expect(await outcome(w.aProject({ teamIds: [newId()] }))).toBe("validation");
    });

    it("can't share a project with a private team the creator isn't on", async () => {
      await expect(w.aProject({ teamIds: [w.eng, w.secret] }, w.member)).rejects.toMatchObject({
        code: "validation",
        field: "teamIds",
      });
    });

    it("refuses a lead from outside the workspace", async () => {
      expect(await outcome(w.aProject({ leadId: w.outsider.id }))).toBe("validation");
    });

    it("lets guests read projects but not create them", async () => {
      expect(await outcome(w.aProject({}, w.guest))).toBe("forbidden");
    });

    it("hides the workspace from outsiders", async () => {
      expect(await outcome(w.aProject({}, w.outsider))).toBe("not_found");
    });
  });

  describe("editing a project", () => {
    it("syncs only the fields that changed", async () => {
      const project = await w.aProject();
      const head = await w.world.syncHead();
      await updateProject(w.member.as, w.ws, project.id, { priority: 2, status: "completed" });
      const [update] = await w.world.syncedSince(head);
      expect(update?.action).toBe("U");
      expect(Object.keys(update?.data ?? {}).sort()).toEqual([
        "completedAt",
        "priority",
        "startedAt",
        "status",
        "updatedAt",
      ]);
    });

    it("records when it was completed, and forgets it when reopened", async () => {
      const project = await w.aProject();
      const done = await updateProject(w.member.as, w.ws, project.id, { status: "completed" });
      expect(done.completedAt).not.toBeNull();
      const reopened = await updateProject(w.owner.as, w.ws, project.id, { status: "planned" });
      expect(reopened.completedAt).toBeNull();
    });

    it("moving it to another team removes it from the old team and sends it, with its milestones, to the new one", async () => {
      const project = await w.aProject({ milestones: [{ id: newId(), name: "M1" }] });
      const head = await w.world.syncHead();
      await updateProject(w.owner.as, w.ws, project.id, { teamIds: [w.ops] });
      expect(await w.syncedSummary(head)).toEqual([
        `project:D:team:${w.eng}`,
        `project:I:team:${w.ops}`,
        `project_milestone:I:team:${w.ops}`,
      ]);
    });

    it("refuses edits from guests, even on the project's team", async () => {
      const project = await w.aProject();
      expect(await outcome(updateProject(w.guest.as, w.ws, project.id, { name: "Guest" }))).toBe(
        "forbidden",
      );
    });

    it("refuses a start date after the target date", async () => {
      const project = await w.aProject();
      const change = updateProject(w.owner.as, w.ws, project.id, {
        startDate: { date: "2028-03-01", resolution: "day" },
        targetDate: { date: "2027-01-01", resolution: "year" },
      });
      expect(await outcome(change)).toBe("validation");
    });
  });

  describe("deleting a project (soft)", () => {
    let project: Awaited<ReturnType<PlanningWorld["aProject"]>>;
    let blockerId = "";
    let issueId = "";
    let synced: string[] = [];

    beforeAll(async () => {
      // Given a project with a milestone, a blocker and an issue
      const blocker = await w.aProject();
      blockerId = blocker.id;
      project = await w.aProject({
        milestones: [{ id: newId(), name: "M" }],
        blockedByIds: [blocker.id],
      });
      issueId = (await w.anEngIssue({ projectId: project.id })).id;
      // When a member deletes it
      const head = await w.world.syncHead();
      await deleteProject(w.member.as, w.ws, project.id);
      synced = await w.syncedKinds(head);
    });

    it("tells clients to drop its dependencies, milestones and the project", () => {
      expect(synced).toEqual(["project_dependency:D", "project_milestone:D", "project:D"]);
    });

    it("keeps the link on its issues, for a restore", async () => {
      const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, issueId));
      expect(row?.projectId).toBe(project.id);
    });

    it("removes its dependencies, so they can't come back in a bootstrap or block loop checks", async () => {
      const deps = await db
        .select()
        .from(schema.projectDependency)
        .where(eq(schema.projectDependency.projectId, project.id));
      expect(deps).toEqual([]);
      // The former blocker can now be blocked by something new
      const newcomer = await w.aProject();
      const dependency = createProjectDependency(w.owner.as, w.ws, {
        id: newId(),
        projectId: blockerId,
        blockedById: newcomer.id,
      });
      expect(await outcome(dependency)).toBe("ok");
    });

    it("lets no new issue join it", async () => {
      await expect(w.anEngIssue({ projectId: project.id })).rejects.toMatchObject({
        field: "projectId",
      });
    });

    it("still lets its issues be edited and taken out of it", async () => {
      expect(
        await outcome(
          updateIssue(w.owner.as, w.ws, issueId, { title: "Renamed", milestoneId: null }),
        ),
      ).toBe("ok");
      expect(await outcome(updateIssue(w.owner.as, w.ws, issueId, { projectId: null }))).toBe("ok");
    });

    it("can't be edited any more", async () => {
      expect(await outcome(updateProject(w.owner.as, w.ws, project.id, { name: "Back" }))).toBe(
        "not_found",
      );
    });

    it("frees its name for a new project", async () => {
      expect(await outcome(w.aProject({ name: project.name }))).toBe("ok");
    });
  });
});
