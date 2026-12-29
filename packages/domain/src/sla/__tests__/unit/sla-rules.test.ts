import { describe, expect, it } from "vitest";
import { defaultSlaRules, describeSlaAction, type SlaRule, slaRulesSchema } from "../../index.ts";

/** "Urgent issues get 24 hours from escalation." */
const urgentIn24h = (over: Partial<SlaRule> = {}): SlaRule => ({
  id: "0190a5d8-0000-7000-8000-000000000001",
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

describe("SLA rules in team settings", () => {
  it("describes an add rule the way the settings page shows it", () => {
    expect(describeSlaAction(urgentIn24h())).toBe("Add SLA of 24 hours from escalation");
  });

  it("describes a remove rule", () => {
    expect(describeSlaAction(urgentIn24h({ action: "remove" }))).toBe("Remove SLA");
  });

  it("ships default rules a team can save as they are", () => {
    let n = 0;
    const ids = () => `0190a5d8-0000-7000-8000-00000000000${++n}`;
    expect(slaRulesSchema.safeParse(defaultSlaRules(ids)).success).toBe(true);
  });

  it("accepts a rule with a condition", () => {
    expect(slaRulesSchema.safeParse([urgentIn24h()]).success).toBe(true);
  });

  it("refuses a rule without any condition", () => {
    const always = urgentIn24h({ when: { kind: "group", combinator: "and", children: [] } });
    expect(slaRulesSchema.safeParse([always]).success).toBe(false);
  });

  it("refuses two rules with the same id", () => {
    expect(slaRulesSchema.safeParse([urgentIn24h(), urgentIn24h()]).success).toBe(false);
  });
});
