/**
 * Projects: larger units of work with a clear outcome, shared by one or more teams, made of issues
 * and optionally split into milestones.
 */
import { z } from "zod";
import { docBodySchema } from "../comment/index.ts";
import { emojiSchema, prioritySchema } from "../issue/index.ts";

export const PROJECT_STATUSES = [
  { id: "backlog", label: "Backlog" },
  { id: "planned", label: "Planned" },
  { id: "started", label: "In Progress" },
  { id: "paused", label: "Paused" },
  { id: "completed", label: "Completed" },
  { id: "canceled", label: "Canceled" },
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]["id"];
export const projectStatusSchema = z.enum(PROJECT_STATUSES.map((s) => s.id) as [ProjectStatus]);

/**
 * How precise a planned date is. "Q4 2027" is a quarter, not October 1st: the date is stored as
 * the first day of its period, with the resolution beside it.
 */
export const DATE_RESOLUTIONS = ["day", "month", "quarter", "half", "year"] as const;
export type DateResolution = (typeof DATE_RESOLUTIONS)[number];
export const dateResolutionSchema = z.enum(DATE_RESOLUTIONS);

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** The first day of the period `date` falls in ("2027-11-14", quarter → "2027-10-01"). */
export function periodStart(date: string, resolution: DateResolution): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  switch (resolution) {
    case "day":
      return iso(y, m, d);
    case "month":
      return iso(y, m, 1);
    case "quarter":
      return iso(y, Math.floor((m - 1) / 3) * 3 + 1, 1);
    case "half":
      return iso(y, m <= 6 ? 1 : 7, 1);
    case "year":
      return iso(y, 1, 1);
  }
}

/** The last day of the period that starts at `start`. */
export function periodEnd(start: string, resolution: DateResolution): string {
  const [y = 0, m = 1, d = 1] = start.split("-").map(Number);
  const months = { day: 0, month: 1, quarter: 3, half: 6, year: 12 }[resolution];
  if (months === 0) return iso(y, m, d);
  // Day 0 of the month after the period is its last day.
  const last = new Date(Date.UTC(y, m - 1 + months, 0));
  return iso(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate());
}

/** "Nov 14, 2027", "Nov 2027", "Q4 2027", "H2 2027", "2027". */
export function formatPeriod(start: string, resolution: DateResolution, locale?: string): string {
  const [y = 0, m = 1, d = 1] = start.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  switch (resolution) {
    case "day":
      return date.toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
    case "month":
      return date.toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" });
    case "quarter":
      return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
    case "half":
      return `H${m <= 6 ? 1 : 2} ${y}`;
    case "year":
      return String(y);
  }
}

const isoDate = z.iso.date("Use YYYY-MM-DD");

/** A planned date: normalized to the start of its period. */
export const plannedDateSchema = z
  .object({ date: isoDate, resolution: dateResolutionSchema })
  .transform((v) => ({ date: periodStart(v.date, v.resolution), resolution: v.resolution }));
export type PlannedDate = z.output<typeof plannedDateSchema>;

/**
 * A project icon: an emoji, or `icon:<name>` for one of the app's icon set. The name is checked
 * for shape only; a name the app doesn't know renders as the default icon.
 */
export const projectIconSchema = z.union([
  z.string().regex(/^icon:[a-z0-9-]{1,40}$/, "Unknown icon"),
  emojiSchema,
]);
export const projectColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color");

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, "Give the project a name")
  .max(80, "Keep it under 80 characters");
export const projectSummarySchema = z.string().trim().max(255, "Keep it under 255 characters");

/** Most teams, members and labels a project can have; guards against runaway requests. */
const MAX_LINKS = 100;
const ids = z.array(z.uuid()).max(MAX_LINKS);

/** Start must not come after the target: compares the start's first day with the target's last. */
function datesInOrder(v: { startDate?: PlannedDate | null; targetDate?: PlannedDate | null }) {
  if (!v.startDate || !v.targetDate) return true;
  return v.startDate.date <= periodEnd(v.targetDate.date, v.targetDate.resolution);
}
const DATE_ORDER = { message: "The start can't be after the target date", path: ["startDate"] };

export const milestoneInputSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Give the milestone a name").max(80),
  description: z.string().trim().max(2000).nullish(),
  targetDate: plannedDateSchema.nullish(),
});
export type MilestoneInput = z.input<typeof milestoneInputSchema>;

export const createProjectSchema = z
  .object({
    id: z.uuid(),
    name: projectNameSchema,
    summary: projectSummarySchema.nullish(),
    icon: projectIconSchema.nullish(),
    color: projectColorSchema.nullish(),
    status: projectStatusSchema.default("backlog"),
    priority: prioritySchema.default(0),
    leadId: z.uuid().nullish(),
    teamIds: ids.min(1, "Pick at least one team"),
    memberIds: ids.default([]),
    labelIds: ids.default([]),
    startDate: plannedDateSchema.nullish(),
    targetDate: plannedDateSchema.nullish(),
    /** A rich text document (Tiptap JSON); checked against the editor schema on the server. */
    description: z.record(z.string(), z.unknown()).nullish(),
    /** Milestones created with the project, in order. */
    milestones: z.array(milestoneInputSchema).max(50).default([]),
    /** Projects this one is blocked by. */
    blockedByIds: ids.default([]),
  })
  .refine(datesInOrder, DATE_ORDER);
export type CreateProjectInput = z.input<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: projectNameSchema,
    summary: projectSummarySchema.nullable(),
    icon: projectIconSchema.nullable(),
    color: projectColorSchema.nullable(),
    status: projectStatusSchema,
    priority: prioritySchema,
    leadId: z.uuid().nullable(),
    teamIds: ids.min(1, "A project needs at least one team"),
    memberIds: ids,
    labelIds: ids,
    startDate: plannedDateSchema.nullable(),
    targetDate: plannedDateSchema.nullable(),
    sortOrder: z.number().finite(),
  })
  .partial();
export type UpdateProjectInput = z.input<typeof updateProjectSchema>;

export const updateMilestoneSchema = milestoneInputSchema
  .omit({ id: true })
  .extend({ sortOrder: z.number().finite() })
  .partial();
export type UpdateMilestoneInput = z.input<typeof updateMilestoneSchema>;

export const createMilestoneSchema = milestoneInputSchema.extend({ projectId: z.uuid() });
export type CreateMilestoneInput = z.input<typeof createMilestoneSchema>;

/** "`projectId` is blocked by `blockedById`". */
export const projectDependencySchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  blockedById: z.uuid(),
});
export type ProjectDependencyInput = z.infer<typeof projectDependencySchema>;

export const projectLabelSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Give the label a name").max(40),
  color: projectColorSchema,
  description: z.string().trim().max(255, "At most 255 characters").nullable().optional(),
});
export const projectLabelPatchSchema = projectLabelSchema
  .pick({ name: true, color: true, description: true })
  .partial();
export type ProjectLabelPatch = z.input<typeof projectLabelPatchSchema>;
export type ProjectLabelInput = z.infer<typeof projectLabelSchema>;

export type SyncedProject = {
  id: string;
  workspaceId: string;
  name: string;
  summary: string | null;
  icon: string | null;
  color: string | null;
  status: ProjectStatus;
  priority: number;
  leadId: string | null;
  creatorId: string | null;
  teamIds: string[];
  memberIds: string[];
  labelIds: string[];
  startDate: string | null;
  startDateResolution: DateResolution | null;
  targetDate: string | null;
  targetDateResolution: DateResolution | null;
  sortOrder: number;
  /** Markdown copy of the description (the rich document is the source of truth). */
  description: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
};

export type SyncedMilestone = {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
  description: string | null;
  targetDate: string | null;
  targetDateResolution: DateResolution | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type SyncedProjectDependency = {
  id: string;
  workspaceId: string;
  projectId: string;
  blockedById: string;
  createdAt: string;
};

export type SyncedProjectLabel = {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  description: string | null;
  createdAt: string;
};

/** Health of a project, set with each project update. */
export const PROJECT_HEALTH = [
  { id: "on_track", name: "On track" },
  { id: "at_risk", name: "At risk" },
  { id: "off_track", name: "Off track" },
] as const;
export type ProjectHealth = (typeof PROJECT_HEALTH)[number]["id"];
export const projectHealthSchema = z.enum(PROJECT_HEALTH.map((h) => h.id) as [ProjectHealth]);

export const projectUpdateCreateSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  health: projectHealthSchema,
  body: docBodySchema,
});
export type ProjectUpdateCreateInput = z.input<typeof projectUpdateCreateSchema>;

export const projectUpdateEditSchema = z
  .object({ health: projectHealthSchema.optional(), body: docBodySchema.optional() })
  .refine((v) => v.health !== undefined || v.body !== undefined, "Nothing to change");
export type ProjectUpdateEditInput = z.input<typeof projectUpdateEditSchema>;

export const projectUpdateReactionSchema = z.object({
  id: z.uuid(),
  updateId: z.uuid(),
  emoji: emojiSchema,
});
export type ProjectUpdateReactionInput = z.infer<typeof projectUpdateReactionSchema>;

/** A project update (health + a short write-up) as clients hold it. */
export type SyncedProjectUpdate = {
  id: string;
  workspaceId: string;
  projectId: string;
  userId: string;
  health: ProjectHealth;
  body: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
};

export type SyncedProjectUpdateReaction = {
  id: string;
  workspaceId: string;
  projectId: string;
  updateId: string;
  userId: string;
  emoji: string;
  createdAt: string;
};

/** One entry of a project's activity: who changed what. `changes` is { field: { from, to } }. */
export type ProjectHistoryEntry = {
  id: string;
  workspaceId: string;
  projectId: string;
  actorId: string | null;
  kind:
    | "created"
    | "updated"
    | "milestone_created"
    | "milestone_updated"
    | "milestone_deleted"
    | "dependency_added"
    | "dependency_removed";
  changes: Record<string, { from: unknown; to: unknown }>;
  createdAt: string;
};

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;

function monthOf(word: string): number | null {
  const i = MONTHS.indexOf(word.slice(0, 3).toLowerCase() as (typeof MONTHS)[number]);
  return i < 0 || word.length < 3 ? null : i + 1;
}

function fullYear(text: string | undefined): number | null {
  if (!text) return null;
  const n = Number(text);
  if (!Number.isInteger(n)) return null;
  if (text.length === 2) return 2000 + n;
  return text.length === 4 && n >= 1970 && n <= 2200 ? n : null;
}

function validDay(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * Read a planned date typed by a person: "Q4", "Q4 2027", "H2 27", "2027", "May", "May 2027",
 * "May 20", "May 20 2027", "05/20/2027", "2027-05-20", "today", "tomorrow". Without a year, the
 * period is the next one that hasn't ended yet. Slash dates are month/day/year unless the first
 * number can't be a month. Null when the text isn't a date.
 */
export function parsePlannedDate(text: string, now = new Date()): PlannedDate | null {
  const t = text.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!t) return null;
  const today = iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
  // The given year, or this year when the period hasn't ended, else next year.
  const pick = (year: number | null, date: (y: number) => string, resolution: DateResolution) => {
    if (year !== null) return { date: periodStart(date(year), resolution), resolution };
    const thisYear = periodStart(date(now.getFullYear()), resolution);
    const y = periodEnd(thisYear, resolution) < today ? now.getFullYear() + 1 : now.getFullYear();
    return { date: periodStart(date(y), resolution), resolution };
  };

  if (t === "today") return { date: today, resolution: "day" };
  if (t === "tomorrow") {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { date: iso(d.getFullYear(), d.getMonth() + 1, d.getDate()), resolution: "day" };
  }

  let m = /^q([1-4])(?: (\d{2}|\d{4}))?$/.exec(t);
  if (m) {
    const q = Number(m[1]);
    const year = m[2] ? fullYear(m[2]) : null;
    if (m[2] && year === null) return null;
    return pick(year, (y) => iso(y, (q - 1) * 3 + 1, 1), "quarter");
  }
  m = /^h([12])(?: (\d{2}|\d{4}))?$/.exec(t);
  if (m) {
    const h = Number(m[1]);
    const year = m[2] ? fullYear(m[2]) : null;
    if (m[2] && year === null) return null;
    return pick(year, (y) => iso(y, h === 1 ? 1 : 7, 1), "half");
  }
  if (/^\d{4}$/.test(t)) {
    const year = fullYear(t);
    return year === null ? null : { date: iso(year, 1, 1), resolution: "year" };
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validDay(y, mo, d) ? { date: iso(y, mo, d), resolution: "day" } : null;
  }
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2}|\d{4}))?$/.exec(t);
  if (m) {
    let [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12) [a, b] = [b, a];
    const year = m[3] ? fullYear(m[3]) : null;
    if (m[3] && year === null) return null;
    const result = pick(year, (y) => iso(y, a, b), "day");
    const [y = 0] = result.date.split("-").map(Number);
    return validDay(y, a, b) ? result : null;
  }
  // "may", "may 2027", "may 20", "may 20 2027", "20 may 2027"
  const words = t.split(" ");
  const monthIndex = words.findIndex((w) => monthOf(w) !== null);
  if (monthIndex < 0) return null;
  const month = monthOf(words[monthIndex] ?? "") ?? 1;
  const rest = words.filter((_, i) => i !== monthIndex);
  const nums = rest.map((w) => w.replace(/(st|nd|rd|th)$/, ""));
  if (nums.length > 2 || nums.some((n) => !/^\d+$/.test(n))) return null;
  // One or two numbers beside the month: a 4-digit one is the year; a short one is the day,
  // unless it is the second of two ("may 20 27" → day 20, year 2027).
  let dayText: string | undefined;
  let yearText: string | undefined;
  if (nums.length === 1) {
    if ((nums[0] ?? "").length === 4) yearText = nums[0];
    else dayText = nums[0];
  } else if (nums.length === 2) {
    [dayText, yearText] = (nums[0] ?? "").length === 4 ? [nums[1], nums[0]] : [nums[0], nums[1]];
  }
  const year = yearText ? fullYear(yearText) : null;
  if (yearText && year === null) return null;
  if (dayText !== undefined) {
    const d = Number(dayText);
    if (dayText.length > 2 || d < 1 || d > 31) return null;
    const result = pick(year, (y) => iso(y, month, d), "day");
    const [y = 0] = result.date.split("-").map(Number);
    return validDay(y, month, d) ? result : null;
  }
  return pick(year, (y) => iso(y, month, 1), "month");
}
