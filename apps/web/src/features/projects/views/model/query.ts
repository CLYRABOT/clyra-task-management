/**
 * From all rows to what a view shows: quick filters, value filters and search, then sort, then
 * groups. Pure functions over ProjectRow, so the layouts and the tests share them.
 */
import { PRIORITIES, PROJECT_HEALTH, PROJECT_STATUSES } from "@clyra/domain";
import { FIELDS, NONE } from "./fields.ts";
import type { ProjectRow } from "./rows.ts";
import type { Calculation, ColumnId, GroupBy, ProjectsView } from "./views.ts";

export type QueryContext = { viewerId: string; search: string };

export function filterRows(
  rows: ProjectRow[],
  view: Pick<ProjectsView, "filters" | "quick" | "hideClosed">,
  ctx: QueryContext,
): ProjectRow[] {
  const q = ctx.search.trim().toLowerCase();
  return rows.filter((r) => {
    if (view.hideClosed && !r.open) return false;
    for (const quick of view.quick) {
      if (
        quick === "mine" &&
        r.project.leadId !== ctx.viewerId &&
        !r.project.memberIds.includes(ctx.viewerId)
      )
        return false;
      if (quick === "attention" && !r.needsAttention) return false;
      if (quick === "ending" && !r.endingSoon) return false;
      if (quick === "stale" && !r.stale) return false;
    }
    for (const f of view.filters) {
      const values = FIELDS[f.column].values?.(r);
      if (values && !values.some((v) => f.values.includes(v))) return false;
    }
    if (q) {
      const hay = `${r.project.name} ${r.project.summary ?? ""} ${r.lead?.name ?? ""} ${r.teams
        .map((t) => `${t.name} ${t.key}`)
        .join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sortRows(rows: ProjectRow[], sort: ProjectsView["sort"]): ProjectRow[] {
  if (!sort) return rows;
  const field = FIELDS[sort.column];
  const dir = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = field.sort(a);
    const y = field.sort(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x < y ? -1 : 1) * dir;
  });
}

export type RowGroup = { key: string; label: string; rows: ProjectRow[] };

/** Groups in a stable, meaningful order; a row in several teams or initiatives shows in each. */
export function groupRows(rows: ProjectRow[], groupBy: GroupBy): RowGroup[] {
  if (groupBy === "none") return [{ key: "all", label: "All", rows }];
  const groups = new Map<string, RowGroup>();
  const add = (key: string, label: string, r: ProjectRow) => {
    const g = groups.get(key) ?? { key, label, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  };
  for (const r of rows) {
    switch (groupBy) {
      case "status":
        add(r.project.status, FIELDS.status.text(r), r);
        break;
      case "health":
        add(r.health ?? NONE, r.health ? FIELDS.health.text(r) : "No updates", r);
        break;
      case "lead":
        add(r.project.leadId ?? NONE, r.lead?.name ?? "No lead", r);
        break;
      case "priority":
        add(String(r.project.priority), PRIORITIES[r.project.priority]?.label ?? "No priority", r);
        break;
      case "team":
        if (r.teams.length === 0) add(NONE, "No team", r);
        for (const t of r.teams) add(t.id, t.name, r);
        break;
      case "initiative":
        if (r.initiatives.length === 0) add(NONE, "No initiative", r);
        for (const i of r.initiatives) add(i.id, i.name, r);
        break;
    }
  }
  const order: Record<string, string[]> = {
    status: PROJECT_STATUSES.map((s) => s.id),
    health: [...PROJECT_HEALTH.map((h) => h.id), NONE],
    priority: ["1", "2", "3", "4", "0"],
  };
  const rank = order[groupBy];
  return [...groups.values()].sort((a, b) => {
    if (rank) return rank.indexOf(a.key) - rank.indexOf(b.key);
    if (a.key === NONE) return 1;
    if (b.key === NONE) return -1;
    return a.label.localeCompare(b.label);
  });
}

/** A footer calculation for one column, as display text. */
export function calculate(rows: ProjectRow[], column: ColumnId, calc: Calculation): string {
  const texts = rows.map((r) => FIELDS[column].text(r));
  const filled = texts.filter((t) => t !== "").length;
  switch (calc) {
    case "count":
      return String(rows.length);
    case "filled":
      return String(filled);
    case "empty":
      return String(rows.length - filled);
    case "percentFilled":
      return rows.length ? `${Math.round((filled / rows.length) * 100)}%` : "0%";
    case "unique":
      return String(new Set(texts.filter((t) => t !== "")).size);
  }
}

/** The CSV of what the view shows: visible columns in order, quoted where needed. */
export function toCsv(rows: ProjectRow[], columns: ColumnId[]): string {
  const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = columns.map((c) => quote(FIELDS[c].label)).join(",");
  const body = rows.map((r) => columns.map((c) => quote(FIELDS[c].text(r))).join(","));
  return [head, ...body].join("\n");
}
