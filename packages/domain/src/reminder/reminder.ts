/**
 * "Remind me" on an issue or a document: one personal row per person per thing, synced to the
 * owner's `user:` group. The worker turns a due reminder into an inbox notification.
 *
 * The time helpers work in the runtime's local time zone, which in the browser is the person's
 * own: "tomorrow" means their tomorrow, at 9:00 their time.
 */
import { z } from "zod";

export const reminderTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("issue"), issueId: z.uuid() }),
  z.object({ kind: z.literal("document"), documentId: z.uuid() }),
]);
export type ReminderTarget = z.infer<typeof reminderTargetSchema>;

/** How far ahead a reminder may be set. */
export const MAX_REMINDER_DAYS = 5 * 365;

const remindAt = z.iso.datetime({ offset: true });

export const setReminderSchema = z.object({
  id: z.uuid(),
  target: reminderTargetSchema,
  remindAt,
});
export type SetReminderInput = z.input<typeof setReminderSchema>;

export const updateReminderSchema = z.object({ remindAt });
export type UpdateReminderInput = z.input<typeof updateReminderSchema>;

export type SyncedReminder = {
  id: string;
  workspaceId: string;
  userId: string;
  issueId: string | null;
  documentId: string | null;
  remindAt: string;
  createdAt: string;
  updatedAt: string;
};

export function reminderMatches(r: SyncedReminder, target: ReminderTarget): boolean {
  return target.kind === "issue"
    ? r.issueId === target.issueId
    : r.documentId === target.documentId;
}

// --- Times -------------------------------------------------------------------------------------

/** Dates without a time of day remind at 9:00. */
const DEFAULT_HOUR = 9;
const DAY_MS = 86_400_000;

const at = (day: Date, hours: number, minutes = 0) => {
  const d = new Date(day);
  d.setHours(hours, minutes, 0, 0);
  return d;
};

const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** Same day of the month, clamped: Jan 31 plus a month is the last day of February. */
const addMonths = (d: Date, n: number) => {
  const x = new Date(d);
  const day = x.getDate();
  x.setDate(1);
  x.setMonth(x.getMonth() + n);
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(day, last));
  return x;
};

/** The next `weekday` (0 = Sunday) strictly after `d`. */
const nextWeekday = (d: Date, weekday: number) => addDays(d, ((weekday - d.getDay() + 6) % 7) + 1);

export type ReminderPreset = { id: string; label: string; at: Date };

/** The quick choices of the Remind me menu. */
export function reminderPresets(now = new Date()): ReminderPreset[] {
  return [
    { id: "hour", label: "An hour from now", at: new Date(now.getTime() + 3_600_000) },
    { id: "3-hours", label: "In 3 hours", at: new Date(now.getTime() + 3 * 3_600_000) },
    { id: "tomorrow", label: "Tomorrow", at: at(addDays(now, 1), DEFAULT_HOUR) },
    { id: "next-week", label: "Next week", at: at(nextWeekday(now, 1), DEFAULT_HOUR) },
    { id: "month", label: "A month from now", at: at(addMonths(now, 1), DEFAULT_HOUR) },
  ];
}

type Unit = "minute" | "hour" | "day" | "week" | "month" | "year";
const UNITS: Record<string, Unit> = {};
for (const [unit, names] of Object.entries({
  minute: ["m", "min", "mins", "minute", "minutes"],
  hour: ["h", "hr", "hrs", "hour", "hours"],
  day: ["d", "day", "days"],
  week: ["w", "wk", "wks", "week", "weeks"],
  month: ["mo", "mos", "month", "months"],
  year: ["y", "yr", "yrs", "year", "years"],
}))
  for (const n of names) UNITS[n] = unit as Unit;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
/** "fri", "thurs" and "friday" all name Friday; at least three letters. */
const byPrefix = (names: string[], word: string) =>
  word.length >= 3 ? names.findIndex((n) => n.startsWith(word)) : -1;

function addUnits(now: Date, n: number, unit: Unit): Date {
  switch (unit) {
    case "minute":
      return new Date(now.getTime() + n * 60_000);
    case "hour":
      return new Date(now.getTime() + n * 3_600_000);
    case "day":
      return addDays(now, n);
    case "week":
      return addDays(now, 7 * n);
    case "month":
      return addMonths(now, n);
    case "year":
      return addMonths(now, 12 * n);
  }
}

/** "4 pm", "4:30pm", "16:00", "noon" → hours and minutes. */
function parseClock(s: string): { h: number; m: number } | null {
  if (s === "noon") return { h: 12, m: 0 };
  if (s === "midnight") return { h: 0, m: 0 };
  const match = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a|p|a\.m\.|p\.m\.)?$/);
  if (!match) return null;
  let h = Number(match[1]);
  const m = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0];
  if (m > 59) return null;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    if (meridiem === "p" && h < 12) h += 12;
    if (meridiem === "a" && h === 12) h = 0;
  } else if (h > 23) return null;
  return { h, m };
}

/** A day (at midnight) and the time to use when none is given. */
function parseDay(s: string, now: Date): { day: Date; hour: number } | null {
  const today = at(now, 0);
  if (s === "today") return { day: today, hour: DEFAULT_HOUR };
  if (s === "tonight") return { day: today, hour: 20 };
  if (["tomorrow", "tmr", "tmrw"].includes(s))
    return { day: addDays(today, 1), hour: DEFAULT_HOUR };
  if (s === "next week") return { day: nextWeekday(today, 1), hour: DEFAULT_HOUR };
  if (s === "next month") return { day: addMonths(today, 1), hour: DEFAULT_HOUR };
  if (s === "weekend" || s === "this weekend")
    return { day: nextWeekday(today, 6), hour: DEFAULT_HOUR };

  const weekday = s.match(/^(?:next |this |on )?([a-z]+)$/);
  if (weekday?.[1]) {
    const i = byPrefix(WEEKDAYS, weekday[1]);
    if (i >= 0) return { day: nextWeekday(today, i), hour: DEFAULT_HOUR };
  }

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return dated(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), today, true);

  const monthFirst = s.match(/^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/);
  const dayFirst = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?(?:,? (\d{4}))?$/);
  const parts = monthFirst
    ? { month: monthFirst[1], day: monthFirst[2], year: monthFirst[3] }
    : dayFirst
      ? { month: dayFirst[2], day: dayFirst[1], year: dayFirst[3] }
      : null;
  if (parts?.month) {
    const month = byPrefix(MONTHS, parts.month);
    if (month < 0) return null;
    const year = parts.year ? Number(parts.year) : today.getFullYear();
    return dated(year, month, Number(parts.day), today, Boolean(parts.year));
  }
  return null;
}

/** A calendar date; without a year, one already gone this year means next year's. */
function dated(year: number, month: number, day: number, today: Date, exactYear: boolean) {
  const d = new Date(year, month, day);
  if (d.getMonth() !== month || d.getDate() !== day) return null; // Feb 30 and the like.
  if (!exactYear && d < today) d.setFullYear(year + 1);
  return { day: d, hour: DEFAULT_HOUR };
}

/**
 * When a typed reminder means ("4 pm", "2 days", "in 5 weeks", "tomorrow 9am", "next fri",
 * "dec 31 at noon", "2027-01-05"), or null when it isn't understood or isn't in the future.
 */
export function parseReminderTime(input: string, now = new Date()): Date | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(in|at|on) /, "")
    .replace(/ from now$/, "");
  if (!s) return null;
  const result = parse(s, now);
  if (!result || result.getTime() <= now.getTime()) return null;
  if (result.getTime() > now.getTime() + MAX_REMINDER_DAYS * DAY_MS) return null;
  return result;
}

function parse(s: string, now: Date): Date | null {
  const relative = s.match(/^(\d+|an?|one) ?([a-z]+)$/);
  if (relative?.[1] && relative[2]) {
    const unit = UNITS[relative[2]];
    const n = /^\d+$/.test(relative[1]) ? Number(relative[1]) : 1;
    if (unit) return addUnits(now, n, unit);
  }
  const clock = parseClock(s);
  if (clock) {
    const today = at(now, clock.h, clock.m);
    return today > now ? today : addDays(today, 1);
  }
  const day = parseDay(s, now);
  if (day) return at(day.day, day.hour);
  // "<day> [at] <time>": try each split, the time being the words after it.
  const words = s.split(" ");
  for (let i = words.length - 1; i > 0; i--) {
    const time = parseClock(words.slice(i).join(" "));
    const left = words.slice(0, i).join(" ").replace(/ at$/, "");
    const d = time && parseDay(left, now);
    if (time && d) return at(d.day, time.h, time.m);
  }
  return null;
}

/** "12 hours from now", for the reminder badge. */
export function reminderDistance(remindAt: Date, now = new Date()): string {
  const minutes = Math.round((remindAt.getTime() - now.getTime()) / 60_000);
  if (minutes < 1) return "Now";
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} from now`;
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  const days = Math.round(hours / 24);
  if (days < 14) return plural(days, "day");
  return plural(Math.round(days / 7), "week");
}
