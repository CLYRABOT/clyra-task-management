import { z } from "zod";

/**
 * Cycles: a team's repeating, time-boxed iterations (like Linear's). Dates are calendar days
 * ("YYYY-MM-DD") in the team's time zone, and a cycle's `endsOn` is exclusive: the day the next
 * one would start. These helpers are pure so the browser and the scheduler agree on the calendar.
 */

export const CYCLE_LIMITS = {
  durationWeeks: { min: 1, max: 8 },
  cooldownWeeks: { min: 0, max: 2 },
  upcomingCount: { min: 1, max: 15 },
} as const;

/** How much a started issue counts toward a cycle's success, next to 1 for a completed one. */
export const STARTED_WEIGHT = 0.25;

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const timeZoneSchema = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

export const cycleSettingsSchema = z
  .object({
    enabled: z.boolean(),
    durationWeeks: z
      .number()
      .int()
      .min(CYCLE_LIMITS.durationWeeks.min)
      .max(CYCLE_LIMITS.durationWeeks.max, "At most 8 weeks"),
    /** 0 Sunday … 6 Saturday. */
    startDay: z.number().int().min(0).max(6),
    cooldownWeeks: z
      .number()
      .int()
      .min(CYCLE_LIMITS.cooldownWeeks.min)
      .max(CYCLE_LIMITS.cooldownWeeks.max, "At most 2 weeks"),
    upcomingCount: z
      .number()
      .int()
      .min(CYCLE_LIMITS.upcomingCount.min, "At least 1")
      .max(CYCLE_LIMITS.upcomingCount.max, "At most 15"),
    autoAddStarted: z.boolean(),
    autoAddCompleted: z.boolean(),
    removeToBacklog: z.boolean(),
    timeZone: timeZoneSchema,
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Nothing to update");
export type CycleSettingsInput = z.infer<typeof cycleSettingsSchema>;

export const cycleUpdateSchema = z
  .object({
    name: z.string().trim().max(80, "At most 80 characters").nullable(),
    description: z.string().trim().max(2000, "At most 2000 characters").nullable(),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Nothing to update");
export type CycleUpdateInput = z.infer<typeof cycleUpdateSchema>;

export type CycleStats = { scope: number; started: number; completed: number };

export type SyncedCycle = {
  id: string;
  workspaceId: string;
  teamId: string;
  number: number;
  name: string | null;
  description: string | null;
  startsOn: string;
  /** Exclusive. */
  endsOn: string;
  completedAt: string | null;
  /** Frozen at completion; null while the cycle is open (clients count live issues). */
  stats: CycleStats | null;
  createdAt: string;
  updatedAt: string;
};

/* ---- Calendar ---- */

/** Today's date in `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function toUtc(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function addDays(day: string, n: number): string {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(day: string): number {
  return toUtc(day).getUTCDay();
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** The latest `startDay` on or before `day`: when cycles are switched on, one runs right away. */
export function previousStart(day: string, startDay: number): string {
  return addDays(day, -((weekdayOf(day) - startDay + 7) % 7));
}

/** The first `startDay` on or after `day`. */
export function nextStart(day: string, startDay: number): string {
  return addDays(day, (startDay - weekdayOf(day) + 7) % 7);
}

export type CycleSchedule = {
  durationWeeks: number;
  startDay: number;
  cooldownWeeks: number;
  upcomingCount: number;
};

export type CycleSlot = { startsOn: string; endsOn: string };

/**
 * The open cycles a team should have on `today`: the one running now (if any) followed by
 * `upcomingCount` upcoming ones. `after` is where the chain continues from: the end of the last
 * cycle that is kept (completed or running); null starts a fresh schedule. A chain that fell
 * behind (the scheduler was off for weeks) skips whole periods rather than creating cycles that
 * have already ended.
 */
export function planCycles(
  schedule: CycleSchedule,
  today: string,
  after: string | null,
): CycleSlot[] {
  const length = schedule.durationWeeks * 7;
  const period = length + schedule.cooldownWeeks * 7;
  let start =
    after === null
      ? previousStart(today, schedule.startDay)
      : nextStart(addDays(after, schedule.cooldownWeeks * 7), schedule.startDay);
  if (daysBetween(start, today) >= length)
    start = addDays(start, Math.floor((daysBetween(start, today) - length) / period + 1) * period);
  const slots: CycleSlot[] = [];
  let upcoming = 0;
  while (upcoming < schedule.upcomingCount) {
    const slot = { startsOn: start, endsOn: addDays(start, length) };
    if (slot.endsOn > today) {
      slots.push(slot);
      if (slot.startsOn > today) upcoming++;
    }
    start = addDays(start, period);
  }
  return slots;
}

export type CyclePhase = "current" | "upcoming" | "past";

export function cyclePhase(
  c: Pick<SyncedCycle, "startsOn" | "endsOn" | "completedAt">,
  today: string,
): CyclePhase {
  if (c.completedAt || c.endsOn <= today) return "past";
  return c.startsOn <= today ? "current" : "upcoming";
}

/** Completed plus a quarter of started, over scope. Null for an empty cycle. */
export function cycleSuccess(stats: CycleStats): number | null {
  if (stats.scope === 0) return null;
  return Math.min(1, (stats.completed + STARTED_WEIGHT * stats.started) / stats.scope);
}

export function cycleName(c: Pick<SyncedCycle, "number" | "name">): string {
  return c.name?.trim() || `Cycle ${c.number}`;
}
