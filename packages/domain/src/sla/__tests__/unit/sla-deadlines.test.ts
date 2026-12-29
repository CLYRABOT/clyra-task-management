import { describe, expect, it } from "vitest";
import { planSla, type SlaRule, slaDeadline, slaLabel, slaStatus } from "../../index.ts";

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

// Friday, 25 December 2026, 10:00 UTC.
const fridayMorning = new Date("2026-12-25T10:00:00Z");

describe("SLA deadlines", () => {
  it("counts clock hours straight through", () => {
    expect(slaDeadline(fridayMorning, "12h", "mon-fri").toISOString()).toBe(
      "2026-12-25T22:00:00.000Z",
    );
  });

  it("skips the weekend for business days in a Monday-Friday week", () => {
    expect(slaDeadline(fridayMorning, "1bd", "mon-fri").toISOString()).toBe(
      "2026-12-28T10:00:00.000Z",
    );
  });

  it("skips Friday and Saturday for business days in a Sunday-Thursday week", () => {
    // Friday is a day off there, so the clock starts on Sunday
    expect(slaDeadline(fridayMorning, "1bd", "sun-thu").toISOString()).toBe(
      "2026-12-28T10:00:00.000Z",
    );
  });

  it("counts every day as a business day in a seven-day week", () => {
    expect(slaDeadline(fridayMorning, "2bd", "all").toISOString()).toBe("2026-12-27T10:00:00.000Z");
  });
});

describe("Applying an SLA rule to an issue", () => {
  const now = fridayMorning;
  const createdAt = new Date("2026-12-24T10:00:00Z");
  const noSla = { slaRuleId: null, slaStartedAt: null, slaBreachesAt: null };
  const openIssue = { createdAt, closed: false, workWeek: "mon-fri" as const, now };
  const urgentSla = { slaRuleId: urgentIn24h().id, slaStartedAt: now, slaBreachesAt: now };

  it("starts the SLA now when the rule counts from escalation", () => {
    expect(planSla({ ...openIssue, current: noSla, rule: urgentIn24h() })).toEqual({
      slaRuleId: urgentIn24h().id,
      slaStartedAt: now,
      slaBreachesAt: new Date("2026-12-26T10:00:00Z"),
    });
  });

  it("counts from the issue's creation when the rule says so", () => {
    const fromCreation = urgentIn24h({ start: "creation" });
    expect(planSla({ ...openIssue, current: noSla, rule: fromCreation })?.slaBreachesAt).toEqual(
      new Date("2026-12-25T10:00:00Z"),
    );
  });

  it("changes nothing while the same rule still matches", () => {
    expect(planSla({ ...openIssue, current: urgentSla, rule: urgentIn24h() })).toBeNull();
  });

  it("keeps the running SLA but forgets the rule when no rule matches any more", () => {
    expect(planSla({ ...openIssue, current: urgentSla, rule: null })).toEqual({ slaRuleId: null });
  });

  it("clears the SLA when the issue is closed", () => {
    const running = { slaRuleId: null, slaStartedAt: now, slaBreachesAt: now };
    expect(planSla({ ...openIssue, closed: true, current: running, rule: urgentIn24h() })).toEqual(
      noSla,
    );
  });

  it("changes nothing on a closed issue that has no SLA", () => {
    expect(planSla({ ...openIssue, closed: true, current: noSla, rule: null })).toBeNull();
  });
});

describe("SLA status on an issue", () => {
  // A 24-hour SLA on 25 December.
  const sla = {
    slaStartedAt: new Date("2026-12-25T00:00:00Z"),
    slaBreachesAt: new Date("2026-12-26T00:00:00Z"),
  };

  it("is on track for the first three quarters of the time", () => {
    expect(slaStatus(sla, new Date("2026-12-25T12:00:00Z"))).toBe("ok");
  });

  it("is high risk in the last quarter", () => {
    expect(slaStatus(sla, new Date("2026-12-25T19:00:00Z"))).toBe("highRisk");
  });

  it("is breached from the deadline on", () => {
    expect(slaStatus(sla, new Date("2026-12-26T00:00:00Z"))).toBe("breached");
  });

  it("has no status on an issue without an SLA", () => {
    expect(slaStatus({ slaStartedAt: null, slaBreachesAt: null })).toBeNull();
  });

  it("says how long until it breaches", () => {
    expect(slaLabel(sla.slaBreachesAt, new Date("2026-12-25T21:00:00Z"))).toBe("Breaches in 3h");
  });

  it("says how long ago it breached", () => {
    expect(slaLabel(sla.slaBreachesAt, new Date("2026-12-28T00:00:00Z"))).toBe("Breached 2d ago");
  });
});
