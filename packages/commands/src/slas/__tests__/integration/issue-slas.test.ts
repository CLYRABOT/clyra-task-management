import { createDb, runMigrations, schema } from "@clyra/db";
import { newId, type SlaRule } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  fireSlaNotifications,
  saveSlaRules,
  updateIssue,
  updateSlaSettings,
} from "../../../index.ts";
import { aWorld } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const HOUR = 3_600_000;

/** A rule for issues of one priority: by default it adds a 24h SLA. */
const aPriorityRule = (priority: number, over: Partial<SlaRule> = {}): SlaRule => ({
  id: newId(),
  when: {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field: "priority", op: "is", values: [String(priority)] }],
  },
  action: "add",
  duration: "24h",
  start: "escalation",
  ...over,
});

describe.skipIf(!url)("SLAs on issues", () => {
  const { db, pool } = createDb(url || "postgres://unused");

  const row = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];

  /**
   * A workspace whose rules give Urgent (priority 1) issues a 24h SLA and remove it from Medium
   * (priority 3) ones. `on` says whether SLAs are switched on yet.
   */
  const aWorkspaceWithSlaRules = async (on = true) => {
    const world = await aWorld(db, "SLA");
    const teamId = (await world.aTeam()).id;
    const assignee = await world.aPerson("Assignee", "member");
    await addTeamMember(world.owner.as, world.workspaceId, teamId, { principalId: assignee.id });
    const urgent = aPriorityRule(1);
    const medium = aPriorityRule(3, { action: "remove" });
    await saveSlaRules(world.owner.as, world.workspaceId, [urgent, medium]);
    if (on) await updateSlaSettings(world.owner.as, world.workspaceId, { enabled: true });
    const anIssueOf = (priority: number, assigneeId: string | null = null) =>
      world.anIssue(teamId, { title: "Customer is down", priority, assigneeId });
    const update = (issueId: string, patch: Parameters<typeof updateIssue>[3]) =>
      updateIssue(world.owner.as, world.workspaceId, issueId, patch);
    return { world, teamId, assignee, urgent, medium, anIssueOf, update };
  };

  beforeAll(() => runMigrations(url));
  afterAll(() => pool.end());

  describe("turning SLAs on", () => {
    it("gives issues no SLA while SLAs are off", async () => {
      const { anIssueOf } = await aWorkspaceWithSlaRules(false);
      expect((await anIssueOf(1)).slaBreachesAt).toBeNull();
    });

    it("applies the rules to issues already open", async () => {
      // Given an Urgent issue made while SLAs were off
      const { world, urgent, anIssueOf } = await aWorkspaceWithSlaRules(false);
      const before = await anIssueOf(1);
      // When SLAs are turned on
      const config = await updateSlaSettings(world.owner.as, world.workspaceId, {
        enabled: true,
        workWeek: "mon-fri",
      });
      // Then the Urgent rule now holds for it
      expect(config).toMatchObject({ enabled: true, workWeek: "mon-fri" });
      const after = await row(before.id);
      expect(after?.slaRuleId).toBe(urgent.id);
      expect(after?.slaBreachesAt).not.toBeNull();
    });
  });

  describe("rules", () => {
    it("starts the rule's SLA when an issue matches it", async () => {
      const { anIssueOf } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(1);
      expect(created.slaStartedAt).not.toBeNull();
      const window =
        Date.parse(created.slaBreachesAt ?? "") - Date.parse(created.slaStartedAt ?? "");
      expect(window).toBe(24 * HOUR);
    });

    it("removes the SLA when a remove rule matches", async () => {
      const { medium, anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(1);
      const lowered = await update(created.id, { priority: 3 });
      expect(lowered.slaBreachesAt).toBeNull();
      expect((await row(created.id))?.slaRuleId).toBe(medium.id);
    });

    it("clears the SLA when the issue is completed", async () => {
      const { teamId, anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(1);
      const [done] = await db
        .select()
        .from(schema.workflowState)
        .where(
          and(eq(schema.workflowState.teamId, teamId), eq(schema.workflowState.type, "completed")),
        );
      const closed = await update(created.id, { stateId: done?.id ?? "" });
      expect(closed.slaBreachesAt).toBeNull();
    });
  });

  describe("an SLA set by hand", () => {
    it("keeps it through edits while the same rule still matches", async () => {
      // Given a Medium issue (the remove rule already matched) with a deadline set by hand
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(3);
      const by = new Date(Date.now() + 5 * HOUR).toISOString();
      const manual = await update(created.id, { slaBreachesAt: by });
      expect(manual.slaBreachesAt).toBe(by);
      // When the issue is renamed
      const renamed = await update(created.id, { title: "Renamed" });
      // Then the remove rule doesn't fire again, and the deadline stays
      expect(renamed.slaBreachesAt).toBe(by);
    });

    it("replaces it when a different rule matches", async () => {
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(3);
      const by = new Date(Date.now() + 5 * HOUR).toISOString();
      await update(created.id, { slaBreachesAt: by });
      const raised = await update(created.id, { priority: 1 });
      expect(raised.slaBreachesAt).not.toBe(by);
    });

    it("is refused while SLAs are off", async () => {
      const { world, anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(2);
      await updateSlaSettings(world.owner.as, world.workspaceId, { enabled: false });
      await expect(
        update(created.id, { slaBreachesAt: new Date(Date.now() + HOUR).toISOString() }),
      ).rejects.toMatchObject({ code: "validation" });
    });
  });

  describe("an SLA or a due date, never both (IS13)", () => {
    const DUE = "2027-03-01";

    it("drops the due date when a rule gives the issue an SLA", async () => {
      // Given a High issue (no rule) due on a date
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(2);
      await update(created.id, { dueDate: DUE });
      // When it becomes Urgent, which the 24h rule matches
      const raised = await update(created.id, { priority: 1 });
      // Then it has the SLA and no due date
      expect(raised.slaBreachesAt).not.toBeNull();
      expect(raised.dueDate).toBeNull();
    });

    it("drops the due date when an SLA is set by hand", async () => {
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(2);
      await update(created.id, { dueDate: DUE });
      const by = new Date(Date.now() + 5 * HOUR).toISOString();
      const manual = await update(created.id, { slaBreachesAt: by });
      expect(manual.dueDate).toBeNull();
    });

    it("refuses a due date while an SLA runs", async () => {
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(1);
      await expect(update(created.id, { dueDate: DUE })).rejects.toMatchObject({
        code: "validation",
        field: "dueDate",
      });
    });

    it("accepts a due date once the SLA is gone", async () => {
      // Given an Urgent issue whose SLA is removed by lowering it to Medium
      const { anIssueOf, update } = await aWorkspaceWithSlaRules();
      const created = await anIssueOf(1);
      await update(created.id, { priority: 3 });
      // Then it can be given a due date
      expect((await update(created.id, { dueDate: DUE })).dueDate).toBe(DUE);
    });
  });

  describe("warning the assignee", () => {
    const at = (h: number) => new Date(Date.now() + h * HOUR);

    /** An Urgent issue with a 24h SLA, assigned, and the assignee's notifications about it. */
    const anAssignedUrgentIssue = async () => {
      const { world, assignee, anIssueOf } = await aWorkspaceWithSlaRules();
      const issue = await anIssueOf(1, assignee.id);
      const fireAt = (h: number) =>
        fireSlaNotifications(db, { now: at(h), workspaceId: world.workspaceId });
      const notified = async () =>
        (
          await db
            .select({ type: schema.notification.type })
            .from(schema.notification)
            .where(
              and(
                eq(schema.notification.issueId, issue.id),
                eq(schema.notification.userId, assignee.id),
              ),
            )
        )
          .map((n) => n.type)
          .sort();
      return { fireAt, notified };
    };

    it("says nothing while the SLA is far from its deadline", async () => {
      const { fireAt, notified } = await anAssignedUrgentIssue();
      await fireAt(1);
      expect(await notified()).toEqual([]);
    });

    it("warns once when the SLA is at high risk, in its last quarter", async () => {
      const { fireAt, notified } = await anAssignedUrgentIssue();
      // A 24h window is at high risk in its last 6h
      await fireAt(19);
      await fireAt(20);
      expect(await notified()).toEqual(["issue_sla_high_risk"]);
    });

    it("warns once more when the SLA is breached", async () => {
      const { fireAt, notified } = await anAssignedUrgentIssue();
      await fireAt(19);
      await fireAt(25);
      await fireAt(26);
      expect(await notified()).toEqual(["issue_sla_breached", "issue_sla_high_risk"]);
    });
  });
});
