import { describe, expect, it } from "vitest";
import {
  defaultSlaRules,
  describeSlaAction,
  planSla,
  type SlaRule,
  slaDeadline,
  slaLabel,
  slaRulesSchema,
  slaStatus,
} from "../../index.ts";

const HOUR = 3_600_000;
const rule = (over: Partial<SlaRule> = {}): SlaRule => ({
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

describe("slaDeadline", () => {
  it("adds clock hours", () => {
    const start = new Date("2026-12-25T10:00:00Z");
    expect(slaDeadline(start, "12h", "mon-fri").toISOString()).toBe("2026-12-25T22:00:00.000Z");
  });
  it("skips days outside the work week for business days", () => {
    // Friday 10:00 + 1 business day (Mon-Fri) = Monday 10:00.
    const friday = new Date("2026-12-25T10:00:00Z");
    expect(slaDeadline(friday, "1bd", "mon-fri").toISOString()).toBe("2026-12-28T10:00:00.000Z");
    // Sun-Thu treats Friday as a day off: start counts from Sunday.
    expect(slaDeadline(friday, "1bd", "sun-thu").toISOString()).toBe("2026-12-28T10:00:00.000Z");
    expect(slaDeadline(friday, "2bd", "all").toISOString()).toBe("2026-12-27T10:00:00.000Z");
  });
});

describe("planSla", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  const createdAt = new Date("2026-12-24T10:00:00Z");
  const none = { slaRuleId: null, slaStartedAt: null, slaBreachesAt: null };
  const base = { createdAt, closed: false, workWeek: "mon-fri" as const, now };

  it("adds from escalation or creation", () => {
    expect(planSla({ ...base, current: none, rule: rule() })).toEqual({
      slaRuleId: rule().id,
      slaStartedAt: now,
      slaBreachesAt: new Date(now.getTime() + 24 * HOUR),
    });
    expect(
      planSla({ ...base, current: none, rule: rule({ start: "creation" }) })?.slaBreachesAt,
    ).toEqual(new Date(createdAt.getTime() + 24 * HOUR));
  });
  it("leaves things alone while the same rule matches", () => {
    const current = { slaRuleId: rule().id, slaStartedAt: now, slaBreachesAt: now };
    expect(planSla({ ...base, current, rule: rule() })).toBeNull();
  });
  it("forgets the rule but keeps the SLA when nothing matches", () => {
    const current = { slaRuleId: rule().id, slaStartedAt: now, slaBreachesAt: now };
    expect(planSla({ ...base, current, rule: null })).toEqual({ slaRuleId: null });
  });
  it("clears everything on closed issues", () => {
    const current = { slaRuleId: null, slaStartedAt: now, slaBreachesAt: now };
    expect(planSla({ ...base, closed: true, current, rule: rule() })).toEqual(none);
    expect(planSla({ ...base, closed: true, current: none, rule: null })).toBeNull();
  });
});

describe("slaStatus", () => {
  const started = new Date("2026-12-25T00:00:00Z");
  const breaches = new Date("2026-12-26T00:00:00Z");
  const sla = { slaStartedAt: started, slaBreachesAt: breaches };
  it("is ok, then high risk in the last quarter, then breached", () => {
    expect(slaStatus(sla, new Date("2026-12-25T12:00:00Z"))).toBe("ok");
    expect(slaStatus(sla, new Date("2026-12-25T19:00:00Z"))).toBe("highRisk");
    expect(slaStatus(sla, breaches)).toBe("breached");
    expect(slaStatus({ slaStartedAt: null, slaBreachesAt: null })).toBeNull();
  });
  it("labels the distance", () => {
    expect(slaLabel(breaches, new Date("2026-12-25T21:00:00Z"))).toBe("Breaches in 3h");
    expect(slaLabel(breaches, new Date("2026-12-28T00:00:00Z"))).toBe("Breached 2d ago");
  });
});

describe("rules", () => {
  it("describes actions like the settings page", () => {
    expect(describeSlaAction(rule())).toBe("Add SLA of 24 hours from escalation");
    expect(describeSlaAction(rule({ action: "remove" }))).toBe("Remove SLA");
  });
  it("ships valid default rules", () => {
    let n = 0;
    const ids = () => `0190a5d8-0000-7000-8000-00000000000${++n}`;
    expect(slaRulesSchema.safeParse(defaultSlaRules(ids)).success).toBe(true);
  });
  it("needs a condition and known fields", () => {
    expect(slaRulesSchema.safeParse([rule()]).success).toBe(true);
    expect(
      slaRulesSchema.safeParse([rule({ when: { kind: "group", combinator: "and", children: [] } })])
        .success,
    ).toBe(false);
    expect(slaRulesSchema.safeParse([rule(), rule()]).success).toBe(false);
  });
});
