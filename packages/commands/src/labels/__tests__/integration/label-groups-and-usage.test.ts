import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveLabel,
  createLabel,
  createProject,
  createProjectLabel,
  deleteLabel,
  deleteProjectLabel,
  labelUsage,
  setIssueLabels,
  updateLabel,
  updateProjectLabel,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Labels: groups, project labels and usage", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let teamId = "";

  /** A workspace label (or group) made by the owner. */
  const aLabel = (name: string, extra: Partial<Parameters<typeof createLabel>[2]> = {}) =>
    createLabel(world.owner.as, world.workspaceId, {
      id: newId(),
      teamId: null,
      name,
      color: "#5e6ad2",
      ...extra,
    });
  const aGroup = (name: string) => aLabel(name, { isGroup: true });
  const labelRow = async (id: string) =>
    (await db.select().from(schema.label).where(eq(schema.label.id, id)))[0];
  const labelIssue = (issueId: string, labelIds: string[]) =>
    setIssueLabels(world.owner.as, world.workspaceId, issueId, { labelIds });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Labels");
    member = await world.aPerson("Member", "member");
    teamId = (await world.aTeam()).id;
  });
  afterAll(() => pool.end());

  describe("label groups", () => {
    it("puts a label in a group, with its description", async () => {
      const type = await aGroup("Type");
      const bug = await aLabel("Bug", { parentId: type.id, description: "Something broke" });
      expect(bug).toMatchObject({ parentId: type.id, description: "Something broke" });
    });

    it("moves an existing label into a group", async () => {
      const type = await aGroup("Kind");
      const loose = await aLabel("Loose");
      await updateLabel(world.owner.as, world.workspaceId, loose.id, { parentId: type.id });
      expect((await labelRow(loose.id))?.parentId).toBe(type.id);
    });

    it("keeps groups one level deep: no label under a plain label, no group in a group", async () => {
      const type = await aGroup("Area");
      const bug = await aLabel("Frontend", { parentId: type.id });
      expect(await outcome(aLabel("Nested", { parentId: bug.id }))).toBe("validation");
      expect(await outcome(aLabel("Inner", { isGroup: true, parentId: type.id }))).toBe(
        "validation",
      );
    });

    it("refuses putting a label in an archived group, new or existing (IS9)", async () => {
      // Given an archived group and a loose label
      const old = await aGroup("Old area");
      await archiveLabel(world.owner.as, world.workspaceId, old.id, { archived: true });
      const loose = await aLabel("Loose one");
      // Then neither a new label nor the loose one can go in it
      expect(await outcome(aLabel("Under old", { parentId: old.id }))).toBe("validation");
      const moving = updateLabel(world.owner.as, world.workspaceId, loose.id, { parentId: old.id });
      expect(await outcome(moving)).toBe("validation");
    });

    it("refuses a team label inside a workspace group", async () => {
      const type = await aGroup("Scope");
      expect(await outcome(aLabel("Team one", { teamId, parentId: type.id }))).toBe("validation");
    });

    it("leaves a deleted group's labels in place, ungrouped", async () => {
      const size = await aGroup("Size");
      const large = await aLabel("Large", { parentId: size.id });
      await deleteLabel(world.owner.as, world.workspaceId, size.id);
      expect((await labelRow(large.id))?.parentId).toBeNull();
    });
  });

  describe("labelling an issue", () => {
    it("allows at most one label from each group", async () => {
      // Given a Size group with Small and Large
      const size = await aGroup("Effort");
      const small = await aLabel("S", { parentId: size.id });
      const large = await aLabel("L", { parentId: size.id });
      const docs = await aLabel("Docs");
      const issue = await world.anIssue(teamId, { labelIds: [small.id, docs.id] });
      // Then two labels of one group are refused, on update and on create
      expect(await outcome(labelIssue(issue.id, [small.id, large.id]))).toBe("validation");
      expect(await outcome(world.anIssue(teamId, { labelIds: [small.id, large.id] }))).toBe(
        "validation",
      );
      // And swapping to the other one is fine
      expect(await outcome(labelIssue(issue.id, [large.id]))).toBe("ok");
    });

    it("never applies a group itself", async () => {
      const priority = await aGroup("Severity");
      const issue = await world.anIssue(teamId);
      expect(await outcome(labelIssue(issue.id, [priority.id]))).toBe("validation");
    });
  });

  describe("usage", () => {
    it("counts the issues per label and when it was last applied, for any member", async () => {
      const counted = await aLabel("Counted");
      await world.anIssue(teamId, { labelIds: [counted.id] });
      await world.anIssue(teamId, { labelIds: [counted.id] });
      const { issueLabels } = await labelUsage(member.as, world.workspaceId);
      const row = issueLabels.find((u) => u.labelId === counted.id);
      expect(row?.count).toBe(2);
      expect(row?.lastAppliedAt).not.toBeNull();
    });
  });

  describe("project labels", () => {
    const aProjectLabel = (by: Person, name = "Q1") =>
      createProjectLabel(by.as, world.workspaceId, { id: newId(), name, color: "#22c55e" });
    const aProjectWith = (labelIds: string[]) =>
      createProject(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Launch ${newId().slice(-6)}`,
        teamIds: [teamId],
        labelIds,
      });

    it("lets members create and rename project labels", async () => {
      const q1 = await aProjectLabel(member);
      await updateProjectLabel(member.as, world.workspaceId, q1.id, {
        name: "Q1 2027",
        description: "Goals",
      });
      const [row] = await db
        .select()
        .from(schema.projectLabel)
        .where(eq(schema.projectLabel.id, q1.id));
      expect(row).toMatchObject({ name: "Q1 2027", description: "Goals" });
    });

    it("counts the projects that carry a label", async () => {
      const q2 = await aProjectLabel(member, "Q2");
      await aProjectWith([q2.id]);
      const usage = await labelUsage(world.owner.as, world.workspaceId);
      expect(usage.projectLabels.find((u) => u.labelId === q2.id)?.count).toBe(1);
    });

    it("lets only admins delete one, and its projects drop it", async () => {
      const q3 = await aProjectLabel(member, "Q3");
      const project = await aProjectWith([q3.id]);
      expect(await outcome(deleteProjectLabel(member.as, world.workspaceId, q3.id))).toBe(
        "forbidden",
      );
      await deleteProjectLabel(world.owner.as, world.workspaceId, q3.id);
      const links = await db
        .select()
        .from(schema.projectLabelLink)
        .where(eq(schema.projectLabelLink.projectId, project?.id ?? ""));
      expect(links).toHaveLength(0);
    });
  });
});
