import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CommandError,
  createLabel,
  createTeam,
  setTeamInheritance,
  setTeamParent,
  updateCycleSettings,
  updateIssue,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** How a command ended, with the refusal's message: "validation: Only sub-teams inherit…". */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return `${e.code}: ${e.message}`;
      throw e;
    },
  );

describe.skipIf(!url)("Sub-teams: what they share with the parent", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let keys = 0;

  async function aParentWithSubTeam() {
    const n = ++keys;
    const parent = (await world.aTeam("Product", `PRD${n}`)).id;
    const sub = (
      await createTeam(world.owner.as, world.workspaceId, {
        name: "Mobile",
        key: `MOB${n}`,
        parentId: parent,
      })
    ).id;
    return { parent, sub };
  }
  const inherit = (teamId: string) =>
    setTeamInheritance(world.owner.as, world.workspaceId, teamId, { inheritStates: true });
  const runCycles = (teamId: string) =>
    updateCycleSettings(world.owner.as, world.workspaceId, teamId, {
      enabled: true,
      timeZone: "UTC",
    });
  const firstCycleOf = async (teamId: string) => {
    const [cycle] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(schema.cycle.number);
    if (!cycle) throw new Error("no cycle");
    return cycle;
  };
  const issueRow = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
  const stateOf = async (issueId: string) =>
    (
      await db
        .select()
        .from(schema.workflowState)
        .where(eq(schema.workflowState.id, (await issueRow(issueId))?.stateId ?? ""))
    )[0];
  const aTeamLabel = (teamId: string, name: string) =>
    createLabel(world.owner.as, world.workspaceId, { id: newId(), name, color: "#ff0000", teamId });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Inherit");
  });
  afterAll(() => pool.end());

  describe("statuses", () => {
    it("uses the sub-team's own statuses until it inherits", async () => {
      const { sub } = await aParentWithSubTeam();
      const issue = await world.anIssue(sub);
      expect((await stateOf(issue.id))?.teamId).toBe(sub);
    });

    it("moves its issues to the parent's status of the same kind when it starts inheriting", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      const issue = await world.anIssue(sub);
      await inherit(sub);
      expect(await stateOf(issue.id)).toMatchObject({ teamId: parent, type: "unstarted" });
    });

    it("starts new issues in the parent's statuses once it inherits", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      await inherit(sub);
      const issue = await world.anIssue(sub);
      expect((await stateOf(issue.id))?.teamId).toBe(parent);
    });

    it("refuses inheritance for a top-level team", async () => {
      const { parent } = await aParentWithSubTeam();
      expect(await refusal(inherit(parent))).toMatch(/Only sub-teams inherit/);
    });
  });

  it("lets the parent's labels go on sub-team issues", async () => {
    const { parent, sub } = await aParentWithSubTeam();
    const release = await aTeamLabel(parent, "Release");
    expect(await outcome(world.anIssue(sub, { labelIds: [release.id] }))).toBe("ok");
  });

  describe("cycles", () => {
    it("puts sub-team issues in the parent's cycles", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      await runCycles(parent);
      const current = await firstCycleOf(parent);
      const issue = await world.anIssue(sub);
      await updateIssue(world.owner.as, world.workspaceId, issue.id, { cycleId: current.id });
      expect((await issueRow(issue.id))?.cycleId).toBe(current.id);
    });

    it("refuses the sub-team its own cycles while the parent runs them", async () => {
      const { parent, sub } = await aParentWithSubTeam();
      await runCycles(parent);
      const own = updateCycleSettings(world.owner.as, world.workspaceId, sub, { enabled: true });
      expect(await refusal(own)).toMatch(/follows its parent team's cycles/);
    });
  });

  describe("moving a sub-team back to the top level", () => {
    it("stops it inheriting", async () => {
      const { sub } = await aParentWithSubTeam();
      await inherit(sub);
      const top = await setTeamParent(world.owner.as, world.workspaceId, sub, { parentId: null });
      expect(top.inheritStates).toBe(false);
    });

    it("brings its issues back to its own statuses", async () => {
      const { sub } = await aParentWithSubTeam();
      await inherit(sub);
      const issue = await world.anIssue(sub);
      await setTeamParent(world.owner.as, world.workspaceId, sub, { parentId: null });
      expect((await stateOf(issue.id))?.teamId).toBe(sub);
    });

    describe("with an issue in a parent cycle carrying a parent label", () => {
      let parent = "";
      let sub = "";
      let issueId = "";
      let pagerId = "";
      beforeAll(async () => {
        ({ parent, sub } = await aParentWithSubTeam());
        await runCycles(parent);
        const cycle = await firstCycleOf(parent);
        pagerId = (await aTeamLabel(parent, "Pager")).id;
        issueId = (await world.anIssue(sub, { title: "Rotate keys", labelIds: [pagerId] })).id;
        await updateIssue(world.owner.as, world.workspaceId, issueId, { cycleId: cycle.id });
        await setTeamParent(world.owner.as, world.workspaceId, sub, { parentId: null });
      });

      it("gives the team its own copy of the label its issues use", async () => {
        const links = await db
          .select({ label: schema.label })
          .from(schema.issueLabel)
          .innerJoin(schema.label, eq(schema.label.id, schema.issueLabel.labelId))
          .where(eq(schema.issueLabel.issueId, issueId));
        expect(links.map((l) => [l.label.name, l.label.teamId])).toEqual([["Pager", sub]]);
      });

      it("leaves the parent's label untouched", async () => {
        const [pager] = await db.select().from(schema.label).where(eq(schema.label.id, pagerId));
        expect(pager?.teamId).toBe(parent);
      });

      it("takes its issues out of the parent's cycles", async () => {
        expect((await issueRow(issueId))?.cycleId).toBeNull();
      });
    });
  });
});
