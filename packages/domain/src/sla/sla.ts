/**
 * Service-level agreements (SLAs): a deadline on an issue. Rules (Settings → Issues → SLAs) add
 * or remove one when an issue matches their filter; anyone who can edit the issue can also set one
 * by hand. The server applies rules inside the issue commands; the browser and the server share
 * the status maths so a chip and a notification agree on "high risk" and "breached".
 */
import { z } from "zod";
import {
  type ISSUE_DATE_FIELDS,
  type ISSUE_SET_FIELDS,
  type IssueViewFilter,
  matchesViewFilter,
  type ViewFilterFacts,
  viewFilterSchema,
} from "../view-filter/index.ts";

/* ---- work week ---- */

export const WORK_WEEKS = ["mon-fri", "sun-thu", "mon-sat", "all"] as const;
export type WorkWeek = (typeof WORK_WEEKS)[number];

export const WORK_WEEK_LABELS: Record<WorkWeek, string> = {
  "mon-fri": "Mon-Fri",
  "sun-thu": "Sun-Thu",
  "mon-sat": "Mon-Sat",
  all: "Every day",
};

/** Working days by `Date#getUTCDay()` (0 is Sunday). */
const WORKING_DAYS: Record<WorkWeek, readonly number[]> = {
  "mon-fri": [1, 2, 3, 4, 5],
  "sun-thu": [0, 1, 2, 3, 4],
  "mon-sat": [1, 2, 3, 4, 5, 6],
  all: [0, 1, 2, 3, 4, 5, 6],
};

/* ---- durations ---- */

type DurationSpec = { label: string; hours?: number; businessDays?: number };

/** The deadlines a rule or a person can pick, shortest first. */
export const SLA_DURATIONS = {
  "1h": { label: "1 hour", hours: 1 },
  "4h": { label: "4 hours", hours: 4 },
  "12h": { label: "12 hours", hours: 12 },
  "24h": { label: "24 hours", hours: 24 },
  "48h": { label: "48 hours", hours: 48 },
  "1bd": { label: "1 business day", businessDays: 1 },
  "2bd": { label: "2 business days", businessDays: 2 },
  "3bd": { label: "3 business days", businessDays: 3 },
  "5bd": { label: "5 business days", businessDays: 5 },
  "1w": { label: "1 week", hours: 7 * 24 },
  "2w": { label: "2 weeks", hours: 14 * 24 },
  "4w": { label: "4 weeks", hours: 28 * 24 },
} as const satisfies Record<string, DurationSpec>;
export type SlaDuration = keyof typeof SLA_DURATIONS;
export const SLA_DURATION_KEYS = Object.keys(SLA_DURATIONS) as [SlaDuration, ...SlaDuration[]];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * When an SLA of `duration` that starts at `start` breaches. Hour-based durations run on the
 * clock; business days skip the days outside the work week, counted in UTC (workspaces have no
 * time zone yet). A start on a day off counts from the next working day at the same time.
 */
export function slaDeadline(start: Date, duration: SlaDuration, workWeek: WorkWeek): Date {
  const spec: DurationSpec = SLA_DURATIONS[duration];
  if (spec.hours !== undefined) return new Date(start.getTime() + spec.hours * HOUR);
  const working = WORKING_DAYS[workWeek];
  let t = start.getTime();
  while (!working.includes(new Date(t).getUTCDay())) t += DAY;
  let left = spec.businessDays ?? 0;
  while (left > 0) {
    t += DAY;
    if (working.includes(new Date(t).getUTCDay())) left--;
  }
  return new Date(t);
}

/* ---- rules ---- */

export const SLA_ACTIONS = ["add", "remove"] as const;
export type SlaAction = (typeof SLA_ACTIONS)[number];

/** Escalation: when the rule started to apply. Creation: when the issue was created. */
export const SLA_STARTS = ["escalation", "creation"] as const;
export type SlaStart = (typeof SLA_STARTS)[number];
export const SLA_START_LABELS: Record<SlaStart, string> = {
  escalation: "From escalation",
  creation: "From creation",
};

/** The fields a rule can match on: what an issue is, not who is looking at it. */
export const SLA_RULE_FIELDS = ["priority", "label", "team", "statusType", "project"] as const;
export type SlaRuleField = (typeof SLA_RULE_FIELDS)[number];

export const MAX_SLA_RULES = 50;

const issueFilter = viewFilterSchema("issue");

export const slaRuleSchema = z
  .object({
    id: z.uuid(),
    when: issueFilter,
    action: z.enum(SLA_ACTIONS),
    duration: z.enum(SLA_DURATION_KEYS).default("24h"),
    start: z.enum(SLA_STARTS).default("escalation"),
  })
  .refine((r) => r.when.children.length > 0, {
    message: "Add at least one condition",
    path: ["when"],
  })
  .refine(
    (r) =>
      r.when.children.every(
        (c) =>
          c.kind === "set" &&
          (SLA_RULE_FIELDS as readonly string[]).includes(c.field) &&
          c.values.length > 0 &&
          !c.values.includes("me"),
      ),
    { message: "Rules match on priority, label, team, status type or project", path: ["when"] },
  );
export type SlaRule = z.infer<typeof slaRuleSchema> & { when: IssueViewFilter };

/** The whole ordered list, saved at once: the first rule that matches an issue decides. */
export const slaRulesSchema = z
  .array(slaRuleSchema)
  .max(MAX_SLA_RULES, `At most ${MAX_SLA_RULES} rules`)
  .refine((rules) => new Set(rules.map((r) => r.id)).size === rules.length, "Duplicate rule ids");

/** Stored rules, tolerant of anything that no longer validates (it is dropped, not applied). */
export function readSlaRules(raw: unknown): SlaRule[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const parsed = slaRuleSchema.safeParse(r);
    return parsed.success ? [parsed.data as SlaRule] : [];
  });
}

/** Settings → Issues → SLAs: the switch and the work week. A field left out keeps its value. */
export const updateSlaSettingsSchema = z
  .object({ enabled: z.boolean(), workWeek: z.enum(WORK_WEEKS) })
  .partial()
  .refine((p) => p.enabled !== undefined || p.workWeek !== undefined, "Nothing to change");
export type UpdateSlaSettingsInput = z.input<typeof updateSlaSettingsSchema>;

export function matchingSlaRule(
  rules: readonly SlaRule[],
  facts: ViewFilterFacts<(typeof ISSUE_SET_FIELDS)[number], (typeof ISSUE_DATE_FIELDS)[number]>,
  now: Date,
): SlaRule | null {
  // Rules never use "me", so there's no viewer to stand in for.
  return rules.find((r) => matchesViewFilter(r.when, facts, { viewerId: "", now })) ?? null;
}

/** The SLA columns of an issue. `slaRuleId` is the rule that last matched, add or remove. */
export type SlaFields = {
  slaRuleId: string | null;
  slaStartedAt: Date | null;
  slaBreachesAt: Date | null;
};

/**
 * What the rules change on an issue, or null for nothing. A rule acts only when it starts to
 * match (the matched rule differs from the one stored), so an SLA set by hand stays until the
 * issue matches a different rule. No match forgets the stored rule but keeps the SLA. Closed
 * issues lose their SLA: the deadline no longer means anything.
 */
export function planSla(input: {
  current: SlaFields;
  createdAt: Date;
  closed: boolean;
  rule: SlaRule | null;
  workWeek: WorkWeek;
  now: Date;
}): Partial<SlaFields> | null {
  const { current, rule, now } = input;
  if (input.closed) {
    const clear = current.slaBreachesAt !== null || current.slaRuleId !== null;
    return clear ? { slaRuleId: null, slaStartedAt: null, slaBreachesAt: null } : null;
  }
  const ruleId = rule?.id ?? null;
  if (ruleId === current.slaRuleId) return null;
  if (!rule) return { slaRuleId: null };
  if (rule.action === "remove")
    return { slaRuleId: rule.id, slaStartedAt: null, slaBreachesAt: null };
  const start = rule.start === "creation" ? input.createdAt : now;
  return {
    slaRuleId: rule.id,
    slaStartedAt: start,
    slaBreachesAt: slaDeadline(start, rule.duration, input.workWeek),
  };
}

/* ---- status ---- */

export type SlaStatus = "ok" | "highRisk" | "breached";

/** A quarter of the window, or less than an hour, left: worth a look now. */
export const SLA_HIGH_RISK_SHARE = 0.25;

/** When an SLA turns high risk: a quarter of its window before the deadline, at least an hour. */
export function slaHighRiskAt(startedAt: Date, breachesAt: Date): Date {
  const window = Math.max(0, breachesAt.getTime() - startedAt.getTime());
  return new Date(breachesAt.getTime() - Math.max(HOUR, window * SLA_HIGH_RISK_SHARE));
}

export function slaStatus(
  sla: { slaStartedAt: string | Date | null; slaBreachesAt: string | Date | null },
  now: Date = new Date(),
): SlaStatus | null {
  if (!sla.slaBreachesAt) return null;
  const breaches = new Date(sla.slaBreachesAt);
  if (now >= breaches) return "breached";
  const started = sla.slaStartedAt ? new Date(sla.slaStartedAt) : breaches;
  return now >= slaHighRiskAt(started, breaches) ? "highRisk" : "ok";
}

/** "3h", "2d", "45m": the distance to (or past) the deadline, for chips. */
export function slaDistance(breachesAt: string | Date, now: Date = new Date()): string {
  const ms = Math.abs(new Date(breachesAt).getTime() - now.getTime());
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))}m`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)}h`;
  if (ms < 14 * DAY) return `${Math.round(ms / DAY)}d`;
  return `${Math.round(ms / (7 * DAY))}w`;
}

/** "Breaches in 3h" or "Breached 2d ago". */
export function slaLabel(breachesAt: string | Date, now: Date = new Date()): string {
  const d = slaDistance(breachesAt, now);
  return new Date(breachesAt) <= now ? `Breached ${d} ago` : `Breaches in ${d}`;
}

/** One sentence for a rule's Then line: "Add SLA of 24 hours from escalation". */
export function describeSlaAction(rule: Pick<SlaRule, "action" | "duration" | "start">): string {
  if (rule.action === "remove") return "Remove SLA";
  return `Add SLA of ${SLA_DURATIONS[rule.duration].label} from ${rule.start}`;
}

/**
 * The rules a workspace starts with when it first turns SLAs on: urgent issues get a day, high
 * priority a week, and anything lower has its SLA removed. Fresh ids each time.
 */
export function defaultSlaRules(makeId: () => string): SlaRule[] {
  const byPriority = (priority: number) => ({
    kind: "group" as const,
    combinator: "and" as const,
    children: [
      {
        kind: "set" as const,
        field: "priority" as const,
        op: "is" as const,
        values: [String(priority)],
      },
    ],
  });
  const add = (priority: number, duration: SlaDuration): SlaRule => ({
    id: makeId(),
    when: byPriority(priority),
    action: "add",
    duration,
    start: "escalation",
  });
  const remove = (priority: number): SlaRule => ({
    id: makeId(),
    when: byPriority(priority),
    action: "remove",
    duration: "24h",
    start: "escalation",
  });
  return [add(1, "24h"), add(2, "1w"), remove(3), remove(4), remove(0)];
}
