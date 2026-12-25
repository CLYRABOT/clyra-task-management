# Clyra Linear-parity backlog: Batch 6, views and dashboards

**Status:** Draft for founder review. Decisions D29–D36 below are proposals until confirmed.
**Date:** 2026-12-25
**Part of:** the [Linear-parity backlog](02-linear-parity.md). The same rules apply: stable task IDs, the definition of done,
and ticking boxes when a task is finished. It also closes the M3 item "Views: … saved views (personal, team, workspace)" in
the [implementation plan](01-implementation-plan.md).

Sources: [dashboards](https://linear.app/docs/dashboards), [insights](https://linear.app/docs/insights),
[custom views](https://linear.app/docs/custom-views), [display options](https://linear.app/docs/display-options) and
[filters](https://linear.app/docs/filters). The founder's screenshots will refine the UI sections before work starts.

---

## 6.1 What Linear does

**Custom views**

- A saved, filtered list of **issues**, **projects** or **initiatives**: sidebar → Views → pick a type → "New view", or
  save the current filters of a team list with `Alt+V` (a "Save view" icon appears next to Display options once a filter
  is set).
- **Scope:** a workspace view ("Workspace views" on the Views page), or a team, project or initiative view ("Team views").
  "Contextual" views made from a team's Issues page sit beside All issues / Active / Backlog.
- Each view has an **owner** (the creator by default, changeable), a name, and can be **favorited** (star → sidebar).
- Edit with "Edit view…", copy with "Duplicate view…", share with "Copy view URL" (a link doesn't grant access).
- **Subscribe:** be notified when an issue is added to the view, or marked completed or canceled, or both. Slack posting
  is the same choice per channel.
- `O` then `V` opens views. Date filters such as Today stay relative.

**Filters**

- `F` opens the filter menu; filters combine with AND, and "Advanced filter" builds nested AND/OR groups.
- Operators: is / is not, is any of / none of, includes any / all / none (labels, links), before / after (dates).
- The main filters are kept in the URL; display options and insight filters aren't.

**Display options** (`Shift+V`)

- Issues: list or board (`Ctrl/⌘+B`); grouping (status, assignee, project, priority, cycle, label, parent, team…),
  sub-grouping (board swim lanes), ordering (status, manual, priority, created, updated, due date), toggles for sub-issues
  and empty groups, and the shown properties.
- Projects and initiatives: list, board (projects) or timeline (week/month/quarter/year); grouping by lead, status,
  health, dates, initiative; a completed window (last week / month / year, all, none).
- Changes are personal; **"Set as default"** makes them the starting point for everyone, and "Reset to default" reverts.

**Insights** (`Ctrl/⌘+Shift+I` in an issue view)

- A chart of the issues in the view: **Measure** on the y-axis (Issue count, Effort, Cycle time, Lead time, Triage time,
  Issue age), **Slice** on the x-axis (any property, or created / completed over time), optional **Segment** by colour.
- Bars for counts and effort; scatterplots with 25/50/75/95 percentile lines for the time measures; **Burn-up**
  (cumulative flow, monthly or weekly) under Slice.
- Clicking a bar, segment, point or table cell filters the view to those issues. A table sits under the chart. Full
  screen, "Copy a link", "Export to CSV".

**Dashboards**

- A page of insights from across teams and projects: each one shown as a **chart**, **metric block** or **table**.
- Workspace, team or personal ("Personal dashboards" are visible only to you); "Move to…" changes the scope; each has an
  owner. Private teams' data only appears on dashboards inside that team or personal ones.
- Create from the Dashboards tab on the Views page ("New dashboard"), or from an insight's menu: "Add to dashboard".
  An insight can be on several dashboards.
- **Dashboard filters** apply to every insight on it (hideable with "saved filters", still applied); each insight can add
  its own. Filters are shared by everyone, so "Current user" and "My teams" are frozen to the people and teams at the time.
- Clicking any slice or number opens the filtered issues. "Refresh data" in the menu.
- Not documented: layout rules (grid, resizing), favorites and limits. The founder's screenshots will settle the layout.

## 6.2 What Clyra has today

- **Filter AST** in `@clyra/domain` (`filter/filter.ts`): AND/OR over state type, state, assignee, priority, label and
  archived, with `evaluateFilter` for the browser. No SQL compiler yet. The team pages All / Active / Backlog are written
  in it (`DEFAULT_TEAM_VIEWS`).
- **Issue toolbar:** a filter menu (status, assignee, priority, label, project) kept in the UI store; display options
  (`lib/display.ts`: grouping, ordering, completed window, properties) kept per browser in `localStorage`.
- **Insights panel** (`issues/components/issue-panels.tsx`, `lib/insights.ts`): bars of issue count or estimate, sliced
  by a property or by created / completed month. No segments, time measures, scatter or burn-up.
- **Projects and initiatives lists** have their own filter bars, display menus and an advanced filter
  (`initiatives/components/toolbar/`).
- **Favorites** (ADR-0011) cover issues, projects, initiatives, cycles, team views and pages; adding "view" and "dashboard"
  kinds is straightforward. The sidebar already draws views of Issues on a guide line.
- **View subscriptions** don't exist; team subscriptions (the team bell) do, and their notification types can be reused.

## 6.3 Decisions (proposed)

| ID  | Question                                | Proposal                                                                                                                                                                                                                                |
| --- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D29 | Core or `ee/`?                          | **Core (AGPL).** Linear puts dashboards on Enterprise, but Insights is already core in Clyra, and views are basic tracker functionality. Revisit if `ee/` needs a headline feature.                                                     |
| D30 | Where does chart data come from?        | **The browser's replica**, like every list today: live, instant, and it already holds exactly what the viewer may see. Archived issues and data outside the replica come later through a server aggregation endpoint (V13).             |
| D31 | Charts: library or hand-drawn SVG?      | **Hand-drawn SVG** components in `packages/ui` (bar, stacked bar, scatter, line/area, metric), following the `dataviz` skill. No new dependency, small bundle, full control of the look. Fall back to visx (MIT) only if it gets heavy. |
| D32 | Who sees and edits a view or dashboard? | Scope decides visibility: personal = owner only; team = the team's members (private teams stay private); workspace = members, not guests. Editing: the owner, plus team owners/admins or workspace admins for shared ones.              |
| D33 | Display options of a saved view         | **Stored on the view** (layout, grouping, ordering, properties) and applied for everyone; a viewer's tweaks are temporary until they "Save" (owner/editors) or are reset. Team pages keep today's per-browser options.                  |
| D34 | "Current user" / "My teams" filters     | Allowed in **views** (relative, like Linear); on **dashboards** they're frozen to concrete ids when saved, as Linear does, so a shared dashboard means the same for everyone.                                                           |
| D35 | Dashboard layout                        | A **12-column grid**; widgets have a width (1/3, 1/2, 2/3, full) and a height (S/M/L), reordered by drag. Not freeform x/y resizing. Refined by the founder's screenshots.                                                              |
| D36 | Slack for view notifications            | **Deferred**, as for teams; the subscribe menu shows the Slack row disabled ("Coming soon").                                                                                                                                            |

## 6.4 Tasks

### A. Foundation

- [ ] **V1 Filter AST, wider.** Add fields so saved views can say what the toolbars can: `team.id`, `project.id`,
      `cycle.id`, `milestone.id`, `creator.id`, `parent.id` (and "has none"), `estimate` (ranges), `dueDate`,
      `createdAt`, `updatedAt`, `completedAt` (before / after / within the last N days, plus Today / Yesterday that stay
      relative), and `subscriber.me` / `assignee.me` placeholders resolved at evaluation time. Project and initiative
      filters get their own AST (status, lead, health, dates, team, initiative) sharing the AND/OR shape.
      Property tests for `evaluateFilter`. The toolbar filter menus read and write the AST instead of their own shapes.
- [ ] **V2 Schema and sync.** Tables `view` (id, workspace, owner, scope: personal | team | workspace, team_id, kind:
      issue | project | initiative, name, icon, color, description, filter jsonb, display jsonb, sort_order, timestamps,
      deleted_at) and `view_subscription` (view, user, on_added, on_done). Sync groups: personal → `user:`, team →
      `team:`, workspace → `wsm:`. Zod schemas in `@clyra/domain/view`; `SyncedView`; bootstrap and replica wiring.
- [ ] **V3 Commands.** `createView`, `updateView` (name, icon, filter, display), `moveView` (scope), `setViewOwner`,
      `duplicateView`, `deleteView`/`restoreView`, `subscribeView`/`unsubscribeView`. Validation with the V1 schemas;
      permissions per D32; audit entries; DB tests including a guest, a private team and someone else's personal view.

### B. Views in the app

- [ ] **V4 Views page.** Sidebar "Views" → `/$workspace/views` with tabs Issues · Projects · Initiatives · Dashboards;
      sections "Workspace views", "Team views" (grouped by team) and "Personal"; rows show icon, name, owner, scope and a
      star. "New view" per tab; a team's own Views page under the team.
- [ ] **V5 Save and edit a view.** "Save view" icon (and `Alt+V`) beside Display options once a filter is set, on team
      issue lists, My issues, Projects and Initiatives. The save dialog: name, icon/colour, description, scope (Personal /
      a team / Workspace). In a view: the name opens a menu with Edit view…, Duplicate view…, Move to…, Change owner…,
      Copy view URL, Subscribe…, Delete. Changing filters or display options shows "Save" / "Reset" in the header.
- [ ] **V6 The view page.** `/$workspace/view/$viewId` renders the right list (issues, projects or initiatives) with the
      saved filter and display, the usual toolbar (filters, display options, find in view, insights), a right-hand view
      details panel (owner, scope, description, counts by assignee/label/project), and favorites (`favorite.kind = view`).
- [ ] **V7 Contextual team views.** "+" beside All issues / Active / Backlog on a team page creates a team view that
      shows as another tab there (as Linear's contextual views). `O` then `V` quick-opens views.
- [ ] **V8 View subscriptions.** Subscribe from the view menu: "An issue is added to the view", "An issue is marked
      completed or canceled". The notification fan-out evaluates subscribed views against `issue.created/updated`
      events on the server, which needs the filter's **SQL compiler or a server-side `evaluateFilter`** over the issue
      row (pick the evaluator: the same TS function, so both sides agree by construction). New notification types
      `view_issue_added`, `view_issue_done`; Slack row disabled (D36).

### C. Insights, upgraded

- [ ] **V9 Chart kit.** SVG components in `packages/ui/src/charts`: bar (vertical, stacked, horizontal), scatter with
      percentile guides, line/area (burn-up), metric block (value, delta vs previous period, sparkline), table. Theme
      tokens for colour, light and dark, keyboard focus and screen-reader table fallback. Follow the `dataviz` skill.
- [ ] **V10 Insight model.** A pure `insight.ts` in `@clyra/domain`: `{ source: issue filter, measure, slice, segment?,
      granularity, chart }` → buckets. Measures: Issue count, Effort (estimate), Cycle time, Lead time, Triage time,
      Issue age (time measures report percentiles). Slices: every grouping plus Created / Completed by week or month and
      Burn-up. Segments: status type, priority, assignee, label, project, team. Unit tests per measure.
- [ ] **V11 Insights panel v2.** The panel uses V9/V10: Measure / Slice / Segment selects, bar or scatter by measure,
      burn-up, a table under the chart, clicking a bar/segment/point/cell filters the list (a temporary filter chip),
      full screen, Copy link, Export to CSV. Opens with `Ctrl/⌘+Shift+I`.

### D. Dashboards

- [ ] **V12 Schema, sync and commands.** Tables `dashboard` (id, workspace, owner, scope, team_id, name, icon,
      description, filter jsonb, sort_order, timestamps, deleted_at) and `dashboard_widget` (dashboard, kind: chart |
      metric | table, title, insight jsonb from V10, own filter jsonb, width, height, sort_order). Commands for create,
      update, move, owner, duplicate, delete/restore, add / update / move / remove widget, and "Add to dashboard" from an
      insight. Sync groups and permissions as views (D32); "Current user"/"My teams" frozen on save (D34).
- [ ] **V13 Dashboard page.** `/$workspace/dashboard/$id`: header (star, name, owner, scope, `···` with Edit, Move to…,
      Change owner…, Duplicate, Refresh data, Delete), the dashboard filter bar (hideable "saved filters"), and the widget
      grid (D35) with drag to reorder, size presets and an edit mode. Each widget: title, its chart, a `···` (Edit,
      Duplicate, Move to another dashboard, Remove), and click-through to the filtered issues on a view page. Empty
      state with suggested starters (Issues created vs completed, Cycle time by team, Open issues by priority, Burn-up of
      a project).
- [ ] **V14 Widget editor.** A side sheet: source (all issues of the scope, or a saved view), filters, measure, slice,
      segment, chart type (offered by measure), granularity, title, size. A live preview while editing.
- [ ] **V15 Server aggregation (later).** `GET …/insights` computing the same buckets in SQL for archived issues and
      teams the viewer's replica doesn't hold, so workspace dashboards cover archived work. Needs the SQL compiler for
      the filter AST (M3) with property tests that it matches `evaluateFilter`.

### E. Quality

- [ ] **V16 e2e and a ui-verifier pass**: save a filtered team list as a view, edit and favorite it, a teammate sees a
      workspace view but not a personal one; subscribe and get a notification when an issue joins the view; build a
      dashboard with a chart, a metric and a table, filter it, click through to issues; desktop and mobile, light and dark.

## 6.5 Suggested order

V1 → V2 → V3 → V4 → V5 → V6 → V7 → V9 → V10 → V11 → V12 → V13 → V14 → V8 → V16 → V15

Views first (they're the data source for everything else), then the chart kit and insights, then dashboards on top.
V8 waits until the server-side evaluator from V1 is settled; V15 is last and can slip to a later batch.

## 6.6 Branches

- `feat/views-core`: V1–V3
- `feat/views-ui`: V4–V7
- `feat/insights-v2`: V9–V11
- `feat/dashboards`: V12–V14
- `feat/view-subscriptions`: V8, then V16
