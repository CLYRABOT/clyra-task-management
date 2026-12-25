/**
 * A saved view of the projects page: which layout, which columns in which order, how rows are
 * filtered, sorted and grouped. Parsed with Zod on the way back from storage; a field that no
 * longer parses falls back to its default, so old views keep working as columns are added.
 */
import { z } from "zod";

export const LAYOUTS = [
  { id: "table", label: "Table", hint: "A spreadsheet you can edit in place" },
  { id: "portfolio", label: "Portfolio", hint: "Health, progress and time at a glance" },
  { id: "board", label: "Board", hint: "Cards by status; drag to change" },
  { id: "gallery", label: "Gallery", hint: "A card for each project" },
  { id: "timeline", label: "Timeline", hint: "Projects as bars from start to target" },
  { id: "calendar", label: "Calendar", hint: "Start and target dates and milestones by day" },
  { id: "workload", label: "Workload", hint: "Open issues per person, week by week" },
] as const;
export type Layout = (typeof LAYOUTS)[number]["id"];

export const COLUMN_IDS = [
  "name",
  "status",
  "health",
  "progress",
  "priority",
  "lead",
  "members",
  "teams",
  "labels",
  "start",
  "target",
  "milestone",
  "issues",
  "initiatives",
  "updated",
  "created",
  "summary",
] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];

export const GROUPINGS = [
  { id: "none", label: "No grouping" },
  { id: "status", label: "Status" },
  { id: "health", label: "Health" },
  { id: "lead", label: "Lead" },
  { id: "team", label: "Team" },
  { id: "priority", label: "Priority" },
  { id: "initiative", label: "Initiative" },
] as const;
export type GroupBy = (typeof GROUPINGS)[number]["id"];

export const QUICK_FILTERS = [
  { id: "mine", label: "Mine" },
  { id: "attention", label: "Needs attention" },
  { id: "ending", label: "Ending soon" },
  { id: "stale", label: "No recent update" },
] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number]["id"];

export const ROW_HEIGHTS = [
  { id: "compact", label: "Compact", px: 36 },
  { id: "default", label: "Default", px: 44 },
  { id: "tall", label: "Tall", px: 56 },
] as const;
export type RowHeight = (typeof ROW_HEIGHTS)[number]["id"];

export const CALCULATIONS = [
  { id: "count", label: "Count" },
  { id: "filled", label: "Filled" },
  { id: "empty", label: "Empty" },
  { id: "percentFilled", label: "% filled" },
  { id: "unique", label: "Unique" },
] as const;
export type Calculation = (typeof CALCULATIONS)[number]["id"];

export const TIMELINE_SCALES = [
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "quarter", label: "Quarter" },
] as const;
export type TimelineScale = (typeof TIMELINE_SCALES)[number]["id"];

const enumOf = <T extends readonly { id: string }[]>(xs: T) =>
  z.enum(xs.map((x) => x.id) as [T[number]["id"], ...T[number]["id"][]]);
const columnId = z.enum(COLUMN_IDS);

export const DEFAULT_COLUMNS: ColumnId[] = [...COLUMN_IDS];
export const DEFAULT_HIDDEN: ColumnId[] = ["members", "initiatives", "created", "summary", "start"];

export const viewSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(60).catch("Untitled view"),
  layout: enumOf(LAYOUTS).catch("table"),
  // Every column once, in display order: columns added later are appended on read.
  columns: z.array(columnId).catch(DEFAULT_COLUMNS),
  hidden: z.array(columnId).catch(DEFAULT_HIDDEN),
  widths: z.record(z.string(), z.number().min(60).max(800)).catch({}),
  frozen: z.number().int().min(0).max(3).catch(1),
  rowHeight: enumOf(ROW_HEIGHTS).catch("default"),
  sort: z
    .object({ column: columnId, dir: z.enum(["asc", "desc"]) })
    .nullable()
    .catch(null),
  filters: z.array(z.object({ column: columnId, values: z.array(z.string()).min(1) })).catch([]),
  quick: z.array(enumOf(QUICK_FILTERS)).catch([]),
  /** Hide completed and canceled projects. */
  hideClosed: z.boolean().catch(false),
  groupBy: enumOf(GROUPINGS).catch("none"),
  calc: z.record(z.string(), enumOf(CALCULATIONS)).catch({}),
  timelineScale: enumOf(TIMELINE_SCALES).catch("month"),
  workloadUnit: z.enum(["issues", "points"]).catch("issues"),
  /** Weekly capacity per person, in the workload unit. */
  capacity: z.number().int().min(1).max(200).catch(8),
});
export type ProjectsView = z.infer<typeof viewSchema>;

/** Columns in the stored order, with the name first and any new columns appended. */
export function normalizeColumns(columns: ColumnId[]): ColumnId[] {
  const seen = new Set<ColumnId>(["name"]);
  const out: ColumnId[] = ["name"];
  for (const c of [...columns, ...COLUMN_IDS]) {
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

export function newView(
  id: string,
  name: string,
  layout: Layout,
  extra: Partial<ProjectsView> = {},
): ProjectsView {
  return {
    id,
    name,
    layout,
    columns: DEFAULT_COLUMNS,
    hidden: DEFAULT_HIDDEN,
    widths: {},
    frozen: 1,
    rowHeight: "default",
    sort: null,
    filters: [],
    quick: [],
    hideClosed: false,
    groupBy: "none",
    calc: {},
    timelineScale: "month",
    workloadUnit: "issues",
    capacity: 8,
    ...extra,
  };
}

/** The views every workspace starts with. Their ids are fixed so they can be told apart. */
export const PRESET_VIEWS: ProjectsView[] = [
  newView("all", "All projects", "table"),
  newView("portfolio", "Portfolio", "portfolio", { hideClosed: true }),
  newView("board", "Board", "board"),
  newView("gallery", "Gallery", "gallery", { hideClosed: true }),
  newView("timeline", "Timeline", "timeline", { hideClosed: true, groupBy: "team" }),
  newView("calendar", "Calendar", "calendar", { hideClosed: true }),
  newView("workload", "Workload", "workload", { hideClosed: true }),
];
