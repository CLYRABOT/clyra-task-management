import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveLabel,
  convertLabelToGroup,
  createLabel,
  mergeLabels,
  setIssueLabels,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Labels: archiving, merging and converting to a group", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let engId = "";
  let designId = "";

  /** A label made by the owner; workspace-wide unless a team is given. */
  const aLabel = async (
    name: string,
    opts: { teamId?: string | null; isGroup?: boolean; parentId?: string | null } = {},
  ) =>
    (
      await createLabel(world.owner.as, world.workspaceId, {
        id: newId(),
        name,
        color: "#4f46e5",
        teamId: opts.teamId ?? null,
        isGroup: opts.isGroup ?? false,
        parentId: opts.parentId ?? null,
      })
    ).id;
  const aGroup = (name: string) => aLabel(name, { isGroup: true });
  const anEngIssue = async (labelIds: string[] = []) =>
    (await world.anIssue(engId, { title: "Labelled", labelIds })).id;
  const labelIssue = (issueId: string, labelIds: string[]) =>
    setIssueLabels(world.owner.as, world.workspaceId, issueId, { labelIds });
  const archive = (id: string, archived = true, by: Person = world.owner) =>
    archiveLabel(by.as, world.workspaceId, id, { archived });
  const merge = (targetId: string, sourceIds: string[], by: Person = world.owner) =>
    mergeLabels(by.as, world.workspaceId, targetId, { sourceIds });
  const labelsOf = async (issueId: string) =>
    (
      await db
        .select({ labelId: schema.issueLabel.labelId })
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, issueId))
    )
      .map((r) => r.labelId)
      .sort();
  const labelRow = async (id: string) =>
    (await db.select().from(schema.label).where(eq(schema.label.id, id)))[0];

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Labels");
    member = await world.aPerson("Member", "member");
    engId = (await world.aTeam("Engineering", "ENG")).id;
    designId = (await world.aTeam("Design", "DES")).id;
  });
  afterAll(() => pool.end());

  describe("archiving", () => {
    it("marks the label archived", async () => {
      const bug = await aLabel("Bug");
      await archive(bug);
      expect((await labelRow(bug))?.archivedAt).not.toBeNull();
    });

    it("keeps an archived label on the issues that have it, when their other labels change", async () => {
      const bug = await aLabel("Crash");
      const other = await aLabel("Other");
      const kept = await anEngIssue([bug]);
      await archive(bug);
      await labelIssue(kept, [bug, other]);
      expect(await labelsOf(kept)).toEqual([bug, other].sort());
    });

    it("refuses to put an archived label on an issue, on update and on create", async () => {
      const bug = await aLabel("Glitch");
      const fresh = await anEngIssue();
      await archive(bug);
      await expect(labelIssue(fresh, [bug])).rejects.toThrow(/archived/);
      await expect(anEngIssue([bug])).rejects.toThrow(/archived/);
    });

    it("lets an unarchived label be applied again", async () => {
      const bug = await aLabel("Flake");
      const fresh = await anEngIssue();
      await archive(bug);
      await archive(bug, false);
      await labelIssue(fresh, [bug]);
      expect(await labelsOf(fresh)).toEqual([bug]);
    });

    it("archives a group together with its labels", async () => {
      const group = await aGroup("Area");
      const a = await aLabel("Frontend", { parentId: group });
      const b = await aLabel("Backend", { parentId: group });
      await archive(group);
      for (const id of [group, a, b]) expect((await labelRow(id))?.archivedAt).not.toBeNull();
    });

    it("brings back the group when one of its labels is unarchived, but not its siblings", async () => {
      const group = await aGroup("Surface");
      const a = await aLabel("Web", { parentId: group });
      const b = await aLabel("Mobile", { parentId: group });
      await archive(group);
      await archive(a, false);
      expect((await labelRow(a))?.archivedAt).toBeNull();
      expect((await labelRow(group))?.archivedAt).toBeNull();
      expect((await labelRow(b))?.archivedAt).not.toBeNull();
    });

    it("refuses a member archiving a workspace label", async () => {
      const a = await aLabel("Members can't archive");
      expect(await outcome(archive(a, true, member))).toBe("forbidden");
    });
  });

  describe("merging", () => {
    it("moves the sources' issues to the target once each and deletes the sources", async () => {
      // Given a target, a workspace source and a team source, on overlapping issues
      const target = await aLabel("Defect");
      const s1 = await aLabel("Bug report");
      const s2 = await aLabel("Bugfix", { teamId: engId });
      const both = await anEngIssue([target, s1]);
      const two = await anEngIssue([s1, s2]);
      const none = await anEngIssue([]);
      // When they are merged (the target in its own source list is ignored)
      const result = await merge(target, [s1, s2, target]);
      // Then each labelled issue carries the target once, and the sources are gone
      expect(result).toEqual({ merged: 2, issuesRelabelled: 2 });
      expect(await labelsOf(both)).toEqual([target]);
      expect(await labelsOf(two)).toEqual([target]);
      expect(await labelsOf(none)).toEqual([]);
      const left = await db
        .select({ id: schema.label.id })
        .from(schema.label)
        .where(inArray(schema.label.id, [s1, s2]));
      expect(left).toEqual([]);
    });

    it("refuses merging one team's label into another team's", async () => {
      const engLabel = await aLabel("Eng only", { teamId: engId });
      const designLabel = await aLabel("Design only", { teamId: designId });
      await expect(merge(engLabel, [designLabel])).rejects.toThrow(/same team/);
    });

    it("refuses merging into a group", async () => {
      const engLabel = await aLabel("Into a group", { teamId: engId });
      const group = await aGroup("Kind");
      await expect(merge(group, [engLabel])).rejects.toThrow(/groups can't be merged/);
    });

    it("refuses a merge that would give an issue two labels of one group", async () => {
      // Given an issue with Low (of the Priority group) and a loose Urgent label
      const group = await aGroup("Priority");
      const high = await aLabel("High", { parentId: group });
      const low = await aLabel("Low", { parentId: group });
      const loose = await aLabel("Urgent");
      await anEngIssue([low, loose]);
      // When Urgent is merged into High, the issue would have High and Low
      await expect(merge(high, [loose])).rejects.toThrow(/another label/);
    });

    it("refuses a member merging workspace labels", async () => {
      const a = await aLabel("Member merge a");
      const b = await aLabel("Member merge b");
      expect(await outcome(merge(a, [b], member))).toBe("forbidden");
    });
  });

  describe("converting to a group", () => {
    const convert = (id: string) => convertLabelToGroup(world.owner.as, world.workspaceId, id);

    it("turns an unused label into a group", async () => {
      const unused = await aLabel("Platform");
      expect((await convert(unused)).isGroup).toBe(true);
    });

    it("refuses a label that is on issues", async () => {
      const used = await aLabel("Ops");
      await anEngIssue([used]);
      await expect(convert(used)).rejects.toThrow(/on 1 issue/);
    });

    it("refuses a label that sits in a group", async () => {
      const group = await aGroup("Tier");
      const child = await aLabel("Child", { parentId: group });
      await expect(convert(child)).rejects.toThrow(/out of its group/);
    });
  });
});
