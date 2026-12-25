# Projects page: views

The projects page becomes a set of saved views over the same rows: a spreadsheet-like table,
a portfolio summary, a board by status, a gallery and a timeline. Everything is built from data
we already sync (status, health from updates, issue progress, lead, members, teams, labels,
dates, milestones, initiatives); there are no budgets or hours in Phase 1.

## Shape

- **View**: `{ id, name, layout, columns (order + hidden), widths, frozen, rowHeight, sort,
  filters, quick, groupBy }`. Views are per user and per workspace, kept in localStorage (read
  back through Zod) like the initiatives list. Shared views need a server table: later.
- **Rows**: one `ProjectRow` per project with everything a view shows, computed once per render
  of the page (`useProjectRows`), so every layout reads the same facts.
- **Table**: TanStack Table v9 owns column order, visibility, pinning, sizing and sort state,
  controlled by the saved view; rows arrive filtered, sorted and grouped by `query.ts`.
- **Columns**: one registry (`columns.tsx`) with label, icon, width, sort key, filter values,
  "filled" test, plain-text value (unique count, CSV) and the cell. Table, footer calculations,
  filters and export all read it.
- **Edits** go through `updateProject` and the existing pickers; guests get read-only cells.

## Steps

- [x] 1. Model: rows, columns, views store with presets; page shell with view tabs, "+ View"
      menu, KPI strip, quick filters (Mine, Needs attention, Ending soon, Stale), search.
- [x] 2. Table: pinned first column, frozen columns, drag to reorder, resize, header menu
      (sort, filter column, move, hide), footer calculations (count, filled, empty, % filled,
      unique), editable cells, grouping.
- [x] 3. Portfolio: summary cards and a health list with progress against time elapsed.
- [x] 4. Board: columns by status, drag a card to change status.
- [x] 5. Gallery: a card per project with a cover from its color.
- [x] 6. Timeline: bars from start to target, day/week/month scale, today line, drag to move
      and drag the ends to change dates, grouped by team, lead or status.
- [x] 7. Manage view panel: name, layout, row height, column width, frozen columns, columns,
      filter, sort, group, duplicate, export CSV, delete.
- [x] 8. Calendar of start and target dates and milestones (drag to move); workload of open
      issues per person and week against a capacity, in issues or points.
- [x] 9. Virtualized rows (@tanstack/react-virtual) in the table, timeline and workload; the
      table footer stays at the bottom of the panel.
- [ ] 10. Later: shared views (server table, sync).
