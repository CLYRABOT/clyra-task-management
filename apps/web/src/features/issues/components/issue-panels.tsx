/** Side panels next to an issue list or board: Insights (a bar chart) and Details (counts). */
import type { SyncedIssue, SyncedWorkflowState } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { cn } from "@clyra/ui/lib/utils";
import { X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { type GroupContext, type Grouping, groupIssues, type IssueGroup } from "../lib/display.ts";
import {
  type InsightBucket,
  insightBuckets,
  MEASURES,
  type Measure,
  SLICES,
  type Slice,
} from "../lib/insights.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import type { IssueFilters } from "../lib/view.ts";
import { setIssuesUi, toggleFilter, useIssuesUi } from "../ui-store.ts";
import { GroupIcon } from "./issue-views.tsx";

function Panel({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={label}
      className="m-2 ml-0 hidden w-[340px] shrink-0 flex-col overflow-hidden rounded-xl border bg-background shadow-xs md:flex xl:w-[380px]"
    >
      <header className="flex h-10 shrink-0 items-center justify-between border-b pr-1.5 pl-4">
        <h2 className="text-[13px] font-medium">{label}</h2>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={`Close ${label.toLowerCase()}`}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </header>
      {children}
    </aside>
  );
}

const close = () => setIssuesUi({ panel: "none" });

/* -------------------------------- Insights --------------------------------- */

function Picker<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger
          aria-label={label}
          size="sm"
          className="h-8 w-full px-2 text-[12px] data-[size=sm]:h-8"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="text-[13px]">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * One series, so one color (the brand primary) and no legend: the axis labels name the bars.
 * Each bar has a hover/focus tooltip, and the table under the chart is the accessible view.
 */
function BarChart({
  buckets,
  measureLabel,
  lookups,
  teamStates,
}: {
  buckets: InsightBucket[];
  measureLabel: string;
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
}) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...buckets.map((b) => b.value));
  const active = buckets.find((b) => b.key === hover);
  return (
    <figure className="flex flex-col gap-1" aria-label={`${measureLabel} chart`}>
      <div className="relative flex h-48 items-end gap-0.5 border-b pr-6">
        <span className="absolute top-0 right-0 text-[11px] text-muted-foreground tabular-nums">
          {max}
        </span>
        <span className="absolute right-0 bottom-0 text-[11px] text-muted-foreground">0</span>
        <span aria-hidden="true" className="absolute inset-x-0 top-2 mr-6 border-t border-dashed" />
        {buckets.map((b) => (
          // A full-height hit area, so short bars are as easy to point at as tall ones.
          <button
            key={b.key}
            type="button"
            aria-label={`${b.label}: ${b.value}`}
            onMouseEnter={() => setHover(b.key)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(b.key)}
            onBlur={() => setHover(null)}
            className="flex h-full max-w-10 min-w-1 flex-1 cursor-default items-end rounded-t outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span
              className={cn(
                "block w-full rounded-t bg-primary transition-opacity",
                hover && hover !== b.key && "opacity-50",
              )}
              style={{
                height: `calc(${(b.value / max) * 100}% - 8px)`,
                minHeight: b.value ? 2 : 0,
              }}
            />
          </button>
        ))}
        {active && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 left-1/2 z-10 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-[12px] whitespace-nowrap shadow-md"
          >
            <span className="text-muted-foreground">{active.label}</span>{" "}
            <span className="font-medium tabular-nums">{active.value}</span>
          </div>
        )}
      </div>
      {buckets.length <= 6 ? (
        <div className="flex gap-0.5 pr-6" aria-hidden="true">
          {buckets.map((b) => (
            <span
              key={b.key}
              className="flex max-w-10 min-w-1 flex-1 justify-center truncate text-[10px] text-muted-foreground"
            >
              {b.group ? (
                <GroupIcon group={b.group} lookups={lookups} teamStates={teamStates} />
              ) : (
                b.label
              )}
            </span>
          ))}
        </div>
      ) : (
        <div
          className="flex justify-between pr-6 text-[10px] text-muted-foreground"
          aria-hidden="true"
        >
          <span>{buckets[0]?.label}</span>
          <span>{buckets[buckets.length - 1]?.label}</span>
        </div>
      )}
    </figure>
  );
}

export function InsightsPanel({
  issues,
  lookups,
  teamStates,
}: {
  issues: SyncedIssue[];
  lookups: IssueLookups;
  teamStates?: SyncedWorkflowState[];
}) {
  const [measure, setMeasure] = useState<Measure>("count");
  const [slice, setSlice] = useState<Slice>("createdMonth");
  const ctx: GroupContext = useMemo(() => ({ ...lookups, teamStates }), [lookups, teamStates]);
  const effective: Slice = slice === "status" && !teamStates ? "statusType" : slice;
  const buckets = useMemo(
    () => insightBuckets(issues, effective, measure, ctx),
    [issues, effective, measure, ctx],
  );
  const total = buckets.reduce((s, b) => s + b.value, 0);
  const measureLabel = MEASURES.find((m) => m.value === measure)?.label ?? "";
  const sliceLabel = SLICES.find((s) => s.value === slice)?.label ?? "";
  const unit = measure === "count" ? (total === 1 ? "issue" : "issues") : "points";

  return (
    <Panel label="Insights" onClose={close}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <p className="text-[12px] text-muted-foreground">
          Analyze the issues in this view. Slice them by a property or by month.
        </p>
        <p className="text-[13px]">
          <span className="text-xl font-semibold tabular-nums">{total}</span>{" "}
          <span className="text-muted-foreground">{unit}</span>
        </p>
        <div className="flex gap-2">
          <Picker label="Measure" value={measure} options={MEASURES} onChange={setMeasure} />
          <Picker label="Slice" value={slice} options={SLICES} onChange={setSlice} />
        </div>
        {buckets.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-muted-foreground">
            No issues to chart for this slice.
          </p>
        ) : (
          <BarChart
            buckets={buckets}
            measureLabel={measureLabel}
            lookups={lookups}
            teamStates={teamStates}
          />
        )}
        {buckets.length > 0 && (
          <table className="w-full text-[12px]">
            <caption className="sr-only">
              {measureLabel} by {sliceLabel.toLowerCase()}
            </caption>
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-1.5 font-normal">
                  {sliceLabel}
                </th>
                <th scope="col" className="py-1.5 text-right font-normal">
                  {measureLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.key} className="border-b border-border/60">
                  <th scope="row" className="py-1.5 text-left font-normal">
                    <span className="flex items-center gap-2">
                      {b.group && (
                        <GroupIcon group={b.group} lookups={lookups} teamStates={teamStates} />
                      )}
                      <span className="truncate">{b.label}</span>
                    </span>
                  </th>
                  <td className="py-1.5 text-right tabular-nums">{b.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Panel>
  );
}

/* --------------------------------- Details --------------------------------- */

const DETAIL_TABS: { value: Grouping; label: string; filter: keyof IssueFilters }[] = [
  { value: "assignee", label: "Assignees", filter: "assigneeIds" },
  { value: "label", label: "Labels", filter: "labelIds" },
  { value: "priority", label: "Priority", filter: "priorities" },
  { value: "project", label: "Projects", filter: "projectIds" },
];

/** The filter value a group stands for ("none" for the empty group, like the filter menu). */
function filterValue(g: IssueGroup): string | number {
  return g.value ?? "none";
}

/**
 * Counts of the view's issues by property. Clicking a row filters the view to it (and again to
 * clear), as in Linear. Counts come from the view before toolbar filters, so rows don't vanish.
 */
export function DetailsPanel({
  issues,
  lookups,
}: {
  issues: SyncedIssue[];
  lookups: IssueLookups;
}) {
  const [tab, setTab] = useState(DETAIL_TABS[0] as (typeof DETAIL_TABS)[number]);
  const filters = useIssuesUi((s) => s.filters);
  const ctx: GroupContext = useMemo(() => ({ ...lookups }), [lookups]);
  const groups = useMemo(
    () =>
      groupIssues(issues, tab.value, ctx).sort((a, b) =>
        // Busiest first, the empty "No …" group last.
        a.value === null ? 1 : b.value === null ? -1 : b.issues.length - a.issues.length,
      ),
    [issues, tab, ctx],
  );
  const selected = filters[tab.filter] as (string | number)[];

  return (
    <Panel label="Details" onClose={close}>
      <div
        role="tablist"
        aria-label="Details by"
        className="flex shrink-0 gap-1 overflow-x-auto p-3 pb-2"
      >
        {DETAIL_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={t.value === tab.value}
            onClick={() => setTab(t)}
            className={cn(
              "h-7 shrink-0 rounded-full px-3 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              t.value === tab.value
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ul
        role="tabpanel"
        aria-label={tab.label}
        className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2"
      >
        {groups.length === 0 && (
          <li className="px-2 py-6 text-center text-[13px] text-muted-foreground">
            No issues in view.
          </li>
        )}
        {groups.map((g) => {
          const on = selected.includes(filterValue(g));
          // The label filter can't express "no label", so that row only counts.
          const filterable = !(tab.value === "label" && g.value === null);
          return (
            <li key={g.key}>
              <button
                type="button"
                disabled={!filterable}
                aria-pressed={filterable ? on : undefined}
                title={on ? `Remove filter: ${g.label}` : `Filter by ${g.label}`}
                onClick={() => toggleFilter(tab.filter, filterValue(g) as never)}
                className={cn(
                  "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:hover:bg-transparent",
                  on && "bg-primary/10 hover:bg-primary/15",
                )}
              >
                <GroupIcon group={g} lookups={lookups} />
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="text-[12px] text-muted-foreground tabular-nums">
                  {g.issues.length}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
