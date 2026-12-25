/** Buckets for the Insights panel: issues sliced by a property or by month, then measured. */
import type { SyncedIssue } from "@clyra/domain";
import { type GroupContext, type Grouping, groupIssues, type IssueGroup } from "./display.ts";

export type Measure = "count" | "estimate";
export const MEASURES: { value: Measure; label: string }[] = [
  { value: "count", label: "Issue count" },
  { value: "estimate", label: "Estimate points" },
];

export type Slice = Exclude<Grouping, "none"> | "createdMonth" | "completedMonth";
export const SLICES: { value: Slice; label: string }[] = [
  { value: "createdMonth", label: "Created date" },
  { value: "completedMonth", label: "Completed date" },
  { value: "status", label: "Status" },
  { value: "statusType", label: "Status type" },
  { value: "assignee", label: "Assignee" },
  { value: "priority", label: "Priority" },
  { value: "label", label: "Label" },
  { value: "project", label: "Project" },
  { value: "cycle", label: "Cycle" },
];

export type InsightBucket = {
  key: string;
  label: string;
  value: number;
  /** The group behind a property slice, so a bar can draw the group's glyph. */
  group?: IssueGroup;
};

const measure = (issues: SyncedIssue[], m: Measure) =>
  m === "count" ? issues.length : issues.reduce((sum, i) => sum + (i.estimate ?? 0), 0);

const monthLabel = (key: string) => {
  const [y, mo] = key.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (mo ?? 1) - 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

/** Every month from the first to the last, so a quiet month shows as an empty bar, not a gap. */
function monthBuckets(
  dates: (string | null)[],
  issues: SyncedIssue[],
  m: Measure,
): InsightBucket[] {
  const byMonth = new Map<string, SyncedIssue[]>();
  issues.forEach((issue, i) => {
    const d = dates[i];
    if (!d) return;
    const key = d.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(issue);
    else byMonth.set(key, [issue]);
  });
  const keys = [...byMonth.keys()].sort();
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return [];
  const out: InsightBucket[] = [];
  let [y, mo] = first.split("-").map(Number) as [number, number];
  // Capped so one ancient issue can't draw hundreds of bars.
  for (let guard = 0; guard < 120; guard++) {
    const key = `${y}-${String(mo).padStart(2, "0")}`;
    out.push({ key, label: monthLabel(key), value: measure(byMonth.get(key) ?? [], m) });
    if (key === last) break;
    mo += 1;
    if (mo > 12) {
      mo = 1;
      y += 1;
    }
  }
  return out;
}

export function insightBuckets(
  issues: SyncedIssue[],
  slice: Slice,
  m: Measure,
  ctx: GroupContext,
): InsightBucket[] {
  if (slice === "createdMonth")
    return monthBuckets(
      issues.map((i) => i.createdAt),
      issues,
      m,
    );
  if (slice === "completedMonth")
    return monthBuckets(
      issues.map((i) => i.completedAt),
      issues,
      m,
    );
  return groupIssues(issues, slice, ctx).map((g) => ({
    key: g.key,
    label: g.label,
    value: measure(g.issues, m),
    group: g,
  }));
}
