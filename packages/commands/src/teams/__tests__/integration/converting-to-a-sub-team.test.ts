import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  convertToSubTeam,
  createLabel,
  planSubTeamConversion,
  setIssueLabels,
  updateCycleSettings,
  updateIssue,
} from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** How a command ended, with the refusal's message: "conflict: 1 member…". */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return `${e.code}: ${e.message}`;
      throw e;
    },
  );

describe.skipIf(!url)("Teams: converting a team into a sub-team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let mate: Person;
  // Platform (the new parent) and Infra (the team being converted)
  let platform = "";
  let infra = "";
  let issueId = "";
  const labels = { platformBug: "", infraBug: "", infraOps: "" };
  let plan: Awaited<ReturnType<typeof planSubTeamConversion>>;
  let parentAfterPlan: string | null | undefined;
  let withoutChoices = "";
  let done: Awaited<ReturnType<typeof convertToSubTeam>>;

  const aTeamLabel = (teamId: string, name: string) =>
    createLabel(world.owner.as, world.workspaceId, { id: newId(), teamId, name, color: "#123456" });
  const firstCycleOf = async (teamId: string) => {
    const [cycle] = await db
      .select()
      .from(schema.cycle)
      .where(eq(schema.cycle.teamId, teamId))
      .orderBy(schema.cycle.number);
    if (!cycle) throw new Error("no cycle");
    return cycle;
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Convert");
    mate = await world.aPerson("Mate");
    const ws = world.workspaceId;
    const as = world.owner.as;

    // Given Infra, with Mate on it (but not on Platform), labels that clash with Platform's by
    // name (bug/Bug, Ops/Ops), and an issue labelled "bug" in Infra's current cycle
    platform = (await world.aTeam("Platform", "PLT")).id;
    infra = (await world.aTeam("Infra", "INF")).id;
    await addTeamMember(as, ws, infra, { principalId: mate.id });
    labels.platformBug = (await aTeamLabel(platform, "Bug")).id;
    labels.infraBug = (await aTeamLabel(infra, "bug")).id;
    await aTeamLabel(platform, "Ops");
    labels.infraOps = (await aTeamLabel(infra, "Ops")).id;
    issueId = (await world.anIssue(infra)).id;
    await setIssueLabels(as, ws, issueId, { labelIds: [labels.infraBug] });
    // Both teams run their own cycles
    await updateCycleSettings(as, ws, infra, { enabled: true, timeZone: "UTC" });
    await updateCycleSettings(as, ws, platform, { enabled: true, timeZone: "UTC" });
    await updateIssue(as, ws, issueId, { cycleId: (await firstCycleOf(infra)).id });

    // When the owner plans the conversion, tries it without choosing, then converts
    plan = await planSubTeamConversion(as, ws, infra, platform);
    parentAfterPlan = (await db.select().from(schema.team).where(eq(schema.team.id, infra)))[0]
      ?.parentId;
    withoutChoices = await refusal(
      convertToSubTeam(as, ws, infra, { parentId: platform, inheritStates: true }),
    );
    done = await convertToSubTeam(as, ws, infra, {
      parentId: platform,
      inheritStates: true,
      labels: { [labels.infraBug]: "merge", [labels.infraOps]: "rename" },
      addMembers: true,
    });
  });
  afterAll(() => pool.end());

  describe("the plan (a dry run)", () => {
    it("finds nothing that blocks the conversion", () => {
      expect(plan.blockers).toEqual([]);
    });

    it("lists the members who aren't on the parent yet", () => {
      expect(plan.missingMembers.map((m) => m.principalId)).toEqual([mate.id]);
    });

    it("lists the labels whose names clash with the parent's, ignoring case", () => {
      expect(plan.labels.map((l) => l.id).sort()).toEqual(
        [labels.infraBug, labels.infraOps].sort(),
      );
    });

    it("lists the team's open cycles and the parent cycle their issues go to", () => {
      expect(plan.cycles?.open.length).toBeGreaterThan(0);
      expect(plan.cycles?.target).not.toBeNull();
    });

    it("changes nothing", () => {
      expect(parentAfterPlan).toBeNull();
    });
  });

  it("refuses to convert until the missing members are dealt with", () => {
    expect(withoutChoices).toMatch(/conflict: 1 member/);
  });

  describe("the conversion", () => {
    it("puts the team under the parent, inheriting statuses and without its own cycles", () => {
      expect(done.team).toMatchObject({
        parentId: platform,
        inheritStates: true,
        cyclesEnabled: false,
      });
    });

    it("reports what it added and merged", () => {
      expect(done).toMatchObject({ membersAdded: 1, labelsMerged: 1 });
    });

    it("adds the missing members to the parent", async () => {
      const onParent = await db
        .select()
        .from(schema.teamMember)
        .where(
          and(eq(schema.teamMember.teamId, platform), eq(schema.teamMember.principalId, mate.id)),
        );
      expect(onParent).toHaveLength(1);
    });

    it("moves its issues onto the parent's statuses", async () => {
      const [issue] = await db.select().from(schema.issue).where(eq(schema.issue.id, issueId));
      const [state] = await db
        .select()
        .from(schema.workflowState)
        .where(eq(schema.workflowState.id, issue?.stateId ?? ""));
      expect(state?.teamId).toBe(platform);
    });

    it("moves its issues into the parent's cycle the plan named", async () => {
      const [issue] = await db.select().from(schema.issue).where(eq(schema.issue.id, issueId));
      expect(issue?.cycleId).toBe(plan.cycles?.target?.id);
    });

    it("closes the team's own open cycles", async () => {
      const stillOpen = await db
        .select()
        .from(schema.cycle)
        .where(and(eq(schema.cycle.teamId, infra), isNull(schema.cycle.completedAt)));
      expect(stillOpen).toHaveLength(0);
    });

    it("replaces a merged label on its issues with the parent's label", async () => {
      const onIssue = await db
        .select({ labelId: schema.issueLabel.labelId })
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, issueId));
      expect(onIssue.map((l) => l.labelId)).toEqual([labels.platformBug]);
    });

    it("renames a kept clashing label with the team's key", async () => {
      const [ops] = await db
        .select()
        .from(schema.label)
        .where(eq(schema.label.id, labels.infraOps));
      expect(ops?.name).toBe("Ops (INF)");
    });
  });

  it("blocks converting a team that is already under that parent", async () => {
    const again = await planSubTeamConversion(world.owner.as, world.workspaceId, infra, platform);
    expect(again.blockers[0]).toMatch(/already under Platform/);
  });
});
