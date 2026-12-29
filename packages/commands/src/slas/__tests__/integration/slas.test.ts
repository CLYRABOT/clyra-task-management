import { createDb, runMigrations, schema } from "@clyra/db";
import { newId, type SlaRule } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createIssue,
  createTeam,
  createWorkspace,
  fireSlaNotifications,
  getSlaSettings,
  saveSlaRules,
  updateIssue,
  updateSlaSettings,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const HOUR = 3_600_000;

describe.skipIf(!url)("slas", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let ws = "";
  let eng = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const issue = async (priority: number, assigneeId: string | null = null) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId: eng,
      title: "Customer is down",
      description: null,
      stateId: null,
      assigneeId,
      priority,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
  const row = async (id: string) =>
    (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
  const rule = (priority: number, over: Partial<SlaRule> = {}): SlaRule => ({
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
  let urgent: SlaRule;
  let medium: SlaRule;

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    ws =
      (await createWorkspace(as(owner), { name: "SLA", urlKey: `sla-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: member, role: "member" });
    await db
      .insert(schema.teamMember)
      .values({ id: newId(), workspaceId: ws, teamId: eng, principalId: member });
    urgent = rule(1);
    medium = rule(3, { action: "remove" });
  });
  afterAll(() => pool.end());

  it("only owners and admins change settings and rules", async () => {
    await expect(updateSlaSettings(as(member), ws, { enabled: true })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(saveSlaRules(as(member), ws, [urgent])).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await getSlaSettings(as(member), ws)).enabled).toBe(false);
  });

  it("rejects rules without conditions or with fields rules can't use", async () => {
    await expect(
      saveSlaRules(as(owner), ws, [
        rule(1, { when: { kind: "group", combinator: "and", children: [] } }),
      ]),
    ).rejects.toMatchObject({ code: "validation" });
    await expect(
      saveSlaRules(as(owner), ws, [
        rule(1, {
          when: {
            kind: "group",
            combinator: "and",
            children: [{ kind: "set", field: "assignee", op: "is", values: ["me"] }],
          },
        }),
      ]),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("does nothing while SLAs are off, then applies the rules to open issues when turned on", async () => {
    await saveSlaRules(as(owner), ws, [urgent, medium]);
    const before = await issue(1);
    expect(before.slaBreachesAt).toBeNull();
    const config = await updateSlaSettings(as(owner), ws, { enabled: true, workWeek: "mon-fri" });
    expect(config).toMatchObject({ enabled: true, workWeek: "mon-fri" });
    const after = await row(before.id);
    expect(after?.slaRuleId).toBe(urgent.id);
    expect(after?.slaBreachesAt).not.toBeNull();
  });

  it("adds an SLA when an issue matches a rule and removes it when a remove rule matches", async () => {
    const created = await issue(1);
    expect(created.slaStartedAt).not.toBeNull();
    const window = Date.parse(created.slaBreachesAt ?? "") - Date.parse(created.slaStartedAt ?? "");
    expect(window).toBe(24 * HOUR);

    const lowered = await updateIssue(as(owner), ws, created.id, { priority: 3 });
    expect(lowered.slaBreachesAt).toBeNull();
    expect((await row(created.id))?.slaRuleId).toBe(medium.id);
  });

  it("keeps an SLA set by hand until a different rule matches", async () => {
    const created = await issue(3);
    const by = new Date(Date.now() + 5 * HOUR).toISOString();
    const manual = await updateIssue(as(owner), ws, created.id, { slaBreachesAt: by });
    expect(manual.slaBreachesAt).toBe(by);
    // Still medium: the remove rule already matched before, so it doesn't fire again.
    const renamed = await updateIssue(as(owner), ws, created.id, { title: "Renamed" });
    expect(renamed.slaBreachesAt).toBe(by);
    // Urgent is a different rule: it replaces the manual deadline.
    const raised = await updateIssue(as(owner), ws, created.id, { priority: 1 });
    expect(raised.slaBreachesAt).not.toBe(by);
  });

  it("clears the SLA when the issue is completed", async () => {
    const created = await issue(1);
    const [done] = await db
      .select()
      .from(schema.workflowState)
      .where(and(eq(schema.workflowState.teamId, eng), eq(schema.workflowState.type, "completed")));
    const closed = await updateIssue(as(owner), ws, created.id, { stateId: done?.id ?? "" });
    expect(closed.slaBreachesAt).toBeNull();
  });

  it("warns the assignee once when high risk and once when breached", async () => {
    const created = await issue(1, member);
    const at = (h: number) => new Date(Date.now() + h * HOUR);
    const notes = () =>
      db
        .select({ type: schema.notification.type })
        .from(schema.notification)
        .where(
          and(eq(schema.notification.issueId, created.id), eq(schema.notification.userId, member)),
        );
    await fireSlaNotifications(db, { now: at(1), workspaceId: ws });
    expect(await notes()).toEqual([]);
    // 24h window: high risk in its last quarter (6h).
    await fireSlaNotifications(db, { now: at(19), workspaceId: ws });
    await fireSlaNotifications(db, { now: at(20), workspaceId: ws });
    expect((await notes()).map((n) => n.type)).toEqual(["issue_sla_high_risk"]);
    await fireSlaNotifications(db, { now: at(25), workspaceId: ws });
    await fireSlaNotifications(db, { now: at(26), workspaceId: ws });
    expect((await notes()).map((n) => n.type).sort()).toEqual([
      "issue_sla_breached",
      "issue_sla_high_risk",
    ]);
  });

  it("starts a workspace with the default rules, once", async () => {
    const fresh =
      (await createWorkspace(as(owner), { name: "Fresh", urlKey: `sla2-${tag}`, logoUrl: null }))
        ?.id ?? "";
    const on = await updateSlaSettings(as(owner), fresh, { enabled: true });
    expect(on.rules.map((r) => [r.action, r.duration])).toEqual([
      ["add", "24h"],
      ["add", "1w"],
      ["remove", "24h"],
      ["remove", "24h"],
      ["remove", "24h"],
    ]);
    // Deleting them all sticks: turning SLAs off and on again doesn't bring them back.
    await saveSlaRules(as(owner), fresh, []);
    await updateSlaSettings(as(owner), fresh, { enabled: false });
    expect((await updateSlaSettings(as(owner), fresh, { enabled: true })).rules).toEqual([]);
  });

  it("refuses a manual SLA while SLAs are off", async () => {
    const created = await issue(2);
    await updateSlaSettings(as(owner), ws, { enabled: false });
    await expect(
      updateIssue(as(owner), ws, created.id, {
        slaBreachesAt: new Date(Date.now() + HOUR).toISOString(),
      }),
    ).rejects.toMatchObject({ code: "validation" });
  });
});
