import { createDb, runMigrations } from "@clyra/db";
import { newId, type SlaRule } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSlaSettings, saveSlaRules, updateSlaSettings } from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** A rule that gives priority-1 issues a 24h SLA. */
const anUrgentRule = (over: Partial<SlaRule> = {}): SlaRule => ({
  id: newId(),
  when: {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field: "priority", op: "is", values: ["1"] }],
  },
  action: "add",
  duration: "24h",
  start: "escalation",
  ...over,
});

describe.skipIf(!url)("SLAs: workspace settings and rules", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "SLA settings");
    member = await world.aPerson("Member", "member");
  });
  afterAll(() => pool.end());

  describe("who may change them", () => {
    it("refuses a plain member turning SLAs on", async () => {
      await expect(
        updateSlaSettings(member.as, world.workspaceId, { enabled: true }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("refuses a plain member saving rules", async () => {
      await expect(
        saveSlaRules(member.as, world.workspaceId, [anUrgentRule()]),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("lets a member read the settings, which start off", async () => {
      expect((await getSlaSettings(member.as, world.workspaceId)).enabled).toBe(false);
    });
  });

  describe("rules", () => {
    it("refuses a rule without conditions", async () => {
      const empty = anUrgentRule({ when: { kind: "group", combinator: "and", children: [] } });
      await expect(saveSlaRules(world.owner.as, world.workspaceId, [empty])).rejects.toMatchObject({
        code: "validation",
      });
    });

    it("refuses a rule on a field rules can't use", async () => {
      const byAssignee = anUrgentRule({
        when: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "set", field: "assignee", op: "is", values: ["me"] }],
        },
      });
      await expect(
        saveSlaRules(world.owner.as, world.workspaceId, [byAssignee]),
      ).rejects.toMatchObject({ code: "validation" });
    });
  });

  describe("default rules", () => {
    it("gives a workspace the default rules the first time SLAs are turned on", async () => {
      const fresh = await aWorld(db, "Fresh");
      const on = await updateSlaSettings(fresh.owner.as, fresh.workspaceId, { enabled: true });
      expect(on.rules.map((r) => [r.action, r.duration])).toEqual([
        ["add", "24h"],
        ["add", "1w"],
        ["remove", "24h"],
        ["remove", "24h"],
        ["remove", "24h"],
      ]);
    });

    it("doesn't bring deleted rules back when SLAs are turned off and on", async () => {
      // Given a workspace that deleted every default rule
      const fresh = await aWorld(db, "Fresh");
      const { owner, workspaceId } = fresh;
      await updateSlaSettings(owner.as, workspaceId, { enabled: true });
      await saveSlaRules(owner.as, workspaceId, []);
      // When SLAs go off and on again
      await updateSlaSettings(owner.as, workspaceId, { enabled: false });
      const on = await updateSlaSettings(owner.as, workspaceId, { enabled: true });
      // Then there are still no rules
      expect(on.rules).toEqual([]);
    });
  });
});
