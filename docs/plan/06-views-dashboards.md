# Clyra Linear-parity backlog: Batch 6, views, dashboards and timeline

**Status:** Draft for founder review. Decisions D29–D38 below are proposals until confirmed.
**Date:** 2026-12-25
**Part of:** the [Linear-parity backlog](02-linear-parity.md). The same rules apply: stable task IDs, the definition of done,
and ticking boxes when a task is finished. It also closes the M3 item "Views: … saved views (personal, team, workspace)" in
the [implementation plan](01-implementation-plan.md).

Sources: [dashboards](https://linear.app/docs/dashboards), [insights](https://linear.app/docs/insights),
[custom views](https://linear.app/docs/custom-views), [display options](https://linear.app/docs/display-options) and
[filters](https://linear.app/docs/filters), [timeline](https://linear.app/docs/timeline),
[project milestones](https://linear.app/docs/project-milestones) and
[project dependencies](https://linear.app/docs/project-dependencies). The founder's screenshots will refine the UI sections before work starts.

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
- `O` then `V` opens views. Date filters such as Today and Yesterday stay relative, using the creator's time zone.
- Contextual team views ("+ Create new view" beside All issues / Active / Backlog) show only on the team's Issues,
  Projects or Initiatives pages, not in the Views menu. To span teams but narrow down, Linear suggests an "All teams" view
  with a team or project filter.
- **The view's right sidebar:** issue views list assignees, labels and projects; project views list leads, teams,
  initiatives and health. Hovering an entry offers a quick filter on it.
- **Temporary filters** can sit in a view's URL: opening the link applies them, but they aren't saved and grant nothing.
  `/{workspace}/issues/ENG-123,ENG-456` opens a one-off list of exactly those issues.
- **Label views** (click a label, or `O` then `L`): a team's label view shows that team's issues with the label; the
  workspace one spans teams. **User views** (`O` then `U`): a person's profile with an "Assigned" tab.
- Example project views from the docs: At risk projects, Quarterly review (completed last quarter vs. the planned
  roadmap), Projects by user, Upcoming releases (by milestone: Alpha, Beta, GA), Projects by initiative. An initiative is a
  hand-picked list tied to a goal; a project view is a filter that keeps itself current.
- Subscriptions are documented for issue views only. Saved initiative views are an Enterprise feature in Linear.
- Not documented: the create/edit form, whether display options are saved with the view, the delete flow, edit rights,
  guests, how to change the owner, URL parameter names, and limits.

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

**Insights** (`Ctrl/⌘+Shift+I`; Business and Enterprise plans in Linear)

- **Where:** a right-hand panel in most issue views: custom views, and team, project and cycle views. Linear recommends a
  workspace-wide custom view as the best home, since it reaches every team and filters on any property. It analyses
  exactly the issues the view shows, after the view's filters.
- **Controls, top to bottom:** an "Insights options" menu ("Show archived issues", and leaving out issues without a
  priority), an expand button for full screen, and the three-dot menu ("Copy a link", "Export to CSV"); then **Measure**
  (y-axis), **Slice** (x-axis) and an optional **Segment** (colour). The options on offer depend on the issues in view.
- **Measures:**

  | Measure     | What it is           | Chart       | Automatic filter                                   |
  | ----------- | -------------------- | ----------- | -------------------------------------------------- |
  | Issue count | Number of issues     | Bar         | None                                               |
  | Effort      | Sum of estimates     | Bar         | None                                               |
  | Cycle time  | Started → completed  | Scatterplot | Only issues that were in progress before finishing |
  | Lead time   | Created → completed  | Scatterplot | Only completed issues                              |
  | Triage time | Time spent in Triage | Scatterplot | Only issues that went through triage               |
  | Issue age   | Time since created   | Scatterplot | None                                               |

- **Burn-up** is a Slice option ("cumulative flow"): with Issue count, each point is the number of issues at that time,
  best segmented by Status type; an issue appears in several snapshots. It's built from **history**, monthly by default
  or week over week, and can include archived issues.
- **Bars:** hover shows the values and percentile breakdown; clicking a bar or a segment filters the view to those issues
  for now. Example from the docs: issue count by assignee, segmented by status.
- **Scatterplots:** hovering shows guide lines at the 25th, 50th, 75th and 95th percentile; clicking a guide zooms the
  y-axis; hovering a point shows the issue's name, ID, slice and segment; clicking it opens the issue.
- **The table under the chart** is linked both ways: hovering a row or cell highlights the chart, hovering the chart
  highlights rows, and selecting a row, column or cell filters the view.
- **Suggested filters:** Created at and Completed at (time windows), Status type (works across teams with different
  status names), Label, Project, Team. The questions it's meant to answer: which projects take the most effort, how fast
  bugs get fixed, how consistently work is prioritised, and whether estimates hold.
- Not documented: units, the full Slice and Segment lists, segment colours or an "Other" bucket, labels for empty values,
  CSV columns, what a copied link keeps, and how sub-issues or unestimated issues count.

**Timeline** (a layout of project views: Display → "Timeline")

- **Projects only**, on purpose: issues stay in list and board, so the timeline is for planning, not implementation.
  Initiative and team project views show it too.
- **Zoom:** week, month, quarter or year (the docs also mention days). Projects can be grouped by initiative or other
  properties; the bars can show milestones, dependencies, lead, members, priority, status and health.
- **Cycles:** a team's cycles can be laid over the timeline.
- **Milestones** are diamonds on their project's bar, with completion percentage; the next unfinished one is yellow.
  Hover or click for details, double-click to open the project filtered to that milestone. Right-click a date on the
  bar to add a milestone there; drag diamonds to move them (Shift or multi-select moves several);
  `⌘/Ctrl+Backspace` deletes the selected one.
- **Dependencies** are end → start only. Hover a bar's end for a handle and drag it onto another project to say "this
  blocks that" (or use the project menu: "Blocked by…" / "Blocking…"). Lines run from the blocker's target end (or
  predicted end) to the blocked project's start: **blue** when fine, **red** when violated. Clicking a line jumps to a
  project or removes the dependency.
- **Moving projects:** dragging a project pushes later backlog or planned projects in its chain along; hold
  `⌘/Ctrl` to leave the chain where it is, or `Shift` to move the whole chain whatever its status.
- **Filters:** "Project has dependencies", "… has blocking dependency", "… has blocked by dependency", "… has violated
  dependencies"; the overview and properties show "Blocked by" and "Blocking".
- Not documented: what a bar looks like, resizing by its ends, how undated projects show, a Today button, grouping
  details and limits. The founder's screenshots will settle those.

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
| D30 | Where does chart data come from?        | **The browser's replica**, like every list today: live, instant, and it already holds exactly what the viewer may see. Archived issues and data outside the replica come later through a server aggregation endpoint (V15).             |
| D31 | Charts: library or hand-drawn SVG?      | **Hand-drawn SVG** components in `packages/ui` (bar, stacked bar, scatter, line/area, metric), following the `dataviz` skill. No new dependency, small bundle, full control of the look. Fall back to visx (MIT) only if it gets heavy. |
| D32 | Who sees and edits a view or dashboard? | Scope decides visibility: personal = owner only; team = the team's members (private teams stay private); workspace = members, not guests. Editing: the owner, plus team owners/admins or workspace admins for shared ones.              |
| D33 | Display options of a saved view         | **Stored on the view** (layout, grouping, ordering, properties) and applied for everyone; a viewer's tweaks are temporary until they "Save" (owner/editors) or are reset. Team pages keep today's per-browser options.                  |
| D34 | "Current user" / "My teams" filters     | Allowed in **views** (relative, like Linear); on **dashboards** they're frozen to concrete ids when saved, as Linear does, so a shared dashboard means the same for everyone.                                                           |
| D35 | Dashboard layout                        | A **12-column grid**; widgets have a width (1/3, 1/2, 2/3, full) and a height (S/M/L), reordered by drag. Not freeform x/y resizing. Refined by the founder's screenshots.                                                              |
| D36 | Slack for view notifications            | **Deferred**, as for teams; the subscribe menu shows the Slack row disabled ("Coming soon").                                                                                                                                            |
| D37 | Timeline: library or our own?           | **Our own**, built on the same date maths as the planned-date picker: a virtualised row list, a scrollable time axis, SVG for dependency lines. Gantt libraries are either paid or don't fit the look.                                  |
| D38 | Undated projects on the timeline        | Listed in their group with no bar and a "Set dates" hint; dragging across the row draws a bar and sets start and target. Dates snap to the zoom (day in week view, week in month view, month in quarter and year views).                |

## 6.4 Tasks

### A. Foundation

- [x] **V1 Filter AST, wider.** Add fields so saved views can say what the toolbars can: `team.id`, `project.id`,
      `cycle.id`, `milestone.id`, `creator.id`, `parent.id` (and "has none"), `estimate` (ranges), `dueDate`,
      `createdAt`, `updatedAt`, `completedAt` (before / after / within the last N days, plus Today / Yesterday that stay
      relative), and `subscriber.me` / `assignee.me` placeholders resolved at evaluation time. Project and initiative
      filters get their own AST (status, lead, health, dates, team, initiative) sharing the AND/OR shape.
      Property tests for `evaluateFilter`. The toolbar filter menus read and write the AST instead of their own shapes.
  - _Done as:_ instead of widening the old issue AST, the initiatives filter tree (set / date / text conditions in
    AND/OR groups, `"me"` and `"none"`) moved to `@clyra/domain` as `view-filter`, with field lists for issues,
    projects and initiatives, `viewFilterSchema(kind)` (fields per kind, at most four groups deep), `matchesViewFilter`,
    `issueFilterFacts` / `projectFilterFacts`, the filter bar helpers, and `freezeMe` for dashboards. Dates gained "is on
    Today / Yesterday" in the view's time zone. The initiatives toolbar now runs on it (and offers Today / Yesterday);
    the issue toolbar converts its filters with `filtersToViewFilter` until V5 moves it onto the shared filter bar. The
    old issue AST stays for the team pages' built-in tabs.
- [x] **V2 Schema and sync.** Tables `view` (id, workspace, owner, scope: personal | team | workspace, team_id, kind:
      issue | project | initiative, name, icon, color, description, filter jsonb, display jsonb, sort_order, timestamps,
      deleted_at) and `view_subscription` (view, user, on_added, on_done). Sync groups: personal → `user:`, team →
      `team:`, workspace → `wsm:`. Zod schemas in `@clyra/domain/view`; `SyncedView`; bootstrap and replica wiring.
- [x] **V3 Commands.** `createView`, `updateView` (name, icon, filter, display), `moveView` (scope), `setViewOwner`,
      `duplicateView`, `deleteView`/`restoreView`, `subscribeView`/`unsubscribeView`. Validation with the V1 schemas;
      permissions per D32; audit entries; DB tests including a guest, a private team and someone else's personal view.
      Done as: migration 0051; `commands/src/views` (writes through `/sync/mutate` ops `create|update|delete|move|owner|
      duplicate|restore:view` and `create|delete:view_subscription`, plus REST under `/views`). Making a view personal
      gives it to the mover; audit entries only for shared views. `SYNC_SCHEMA_VERSION` 25.

### B. Views in the app

- [x] **V4 Views page.** Sidebar "Views" → `/$workspace/views` with tabs Issues · Projects · Initiatives · Dashboards;
      sections "Workspace views", "Team views" (grouped by team) and "Personal"; rows show icon, name, owner, scope and a
      star. "New view" per tab; a team's own Views page under the team.
      Done as: `features/views` (`/$workspace/views?tab=`, `/$workspace/team/$teamKey/views`, sidebar "Views" in
      Workspace and under each team). Favorites gained `kind = view` here (migration 0052) for the row stars. "New view"
      asks name, description and who can see it, then opens `/$workspace/view/$viewId`, a header-only page until V6.
      Dashboards tab is a placeholder until V12. e2e `e2e/views.spec.ts` written, not run.
- [x] **V5 Save and edit a view.** "Save view" icon (and `Alt+V`) beside Display options once a filter is set, on team
      issue lists, My issues, Projects and Initiatives. The save dialog: name, icon/colour, description, scope (Personal /
      a team / Workspace). In a view: the name opens a menu with Edit view…, Duplicate view…, Move to…, Change owner…,
      Copy view URL, Subscribe…, Delete. Changing filters or display options shows "Save" / "Reset" in the header.
      Done as: a `SaveViewButton` slot (shared/lib/save-view-slot.tsx, provided by the app shell like the favorites
      star) on team issue lists (when filtered; saves team + tab state types + filters + display, team scope preselected),
      My issues (always; the tab becomes assignee/creator/subscriber = me) and Initiatives (when filtered; tab statuses +
      filter). Projects waits for the projects-page views work. One `ViewEditorDialog` creates and edits (icon via the
      project icon picker). The menu has Edit, Duplicate, Move to, Change owner (shared views), Copy view URL and Delete
      (with Undo); Subscribe comes with V8, and the header "Save" / "Reset" with V6, once the view shows its list.
- [x] **V6 The view page.** `/$workspace/view/$viewId` renders the right list (issues, projects or initiatives) with the
      saved filter and display, the usual toolbar (filters, display options, find in view, insights), a right-hand view
      details panel (owner, scope, description; for issues counts by assignee, label and project, for projects by lead,
      team, initiative and health, each with a hover quick filter), and favorites (`favorite.kind = view`). Temporary
      filters are kept in the URL (`?f=…`, the filter AST encoded) and show "Save" / "Reset" to the view's editors.
      Starter templates on the empty Views tabs: At risk projects, Projects by initiative, Upcoming milestones, My open
      bugs, Done this week.
      Done as: issue views reuse the issue list/board with the view's own display options (an `IssueDisplayProvider`
      override, so team pages keep theirs) and the display menu; initiative views reuse the initiatives list
      (`SavedInitiativesList`); project views get a simple grouped list (none/status/lead/initiative) until the projects
      page work lands. Temporary filters are quick filters from the details panel, encoded in `?f=`, shown as chips
      with Reset and (editors) Save; changed issue display options count as unsaved too. Find in view is the existing
      FindBar. Templates: My open bugs (or My open issues without a "Bug" label), Done this week, At risk projects,
      Projects by initiative, Ending soon (in place of Upcoming milestones, which isn't a view kind), Active initiatives.
      A full filter builder on the view page is still to come (the toolbar's filter menu speaks the old issue AST).
- [x] **V7 Contextual team views.** "+" beside All issues / Active / Backlog on a team page creates a team view that
      shows as another tab there (as Linear's contextual views), not in the Views page sections. `O` then `V`
      quick-opens views.
      Done as: `view.contextual` (migration 0053; only team views, cleared when moved out of the team scope).
      `TeamViewTabs` on the team issues page lists the team's tabs after Backlog; "+" creates "New view" from the page's
      team, tab and filters and opens it at `/$workspace/team/$teamKey/view/$viewId?edit` with the editor up. Team tabs
      stay out of the Views page lists; favorites and the O V picker open them under their team.
- [ ] **V7a Label, people and ad-hoc views.** `/$workspace/label/$labelId` (workspace) and the team equivalent list the
      label's issues with the normal toolbar; labels on issue rows and the label settings page link there; `O` then
      `L` picks a label. `O` then `U` picks a person and opens their profile's "Assigned" tab (members page profile).
      `/$workspace/issues/ENG-1,ENG-2` opens a one-off list of those issues (unknown or hidden identifiers are skipped
      quietly) with a "Save as view" button.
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
      granularity, options: { archived, withoutPriority } }` → buckets, plus per-issue points for scatter measures.
      Measures and their automatic filters exactly as in 6.1: Issue count, Effort, Cycle time (`startedAt →
      completedAt`), Lead time (`createdAt → completedAt`), Issue age, Triage time (from history, V10a). Time measures
      in days with hours under a day, and 25/50/75/95th percentiles. Slices: every grouping, Created / Completed by week
      or month, and Burn-up. Segments: status type, status, priority, assignee, label, project, team, cycle; more than 8
      segments fold into "Other". Empty values get named buckets ("No assignee", "No estimate", "No project"…).
      Sub-issues count as issues; unestimated issues add 0 to Effort and show in a "No estimate" note. Unit tests per
      measure and slice.
- [ ] **V10a Issue history for charts.** Burn-up and Triage time need what the replica lacks: past states. A server
      endpoint `GET …/insights/history` reads `issue_history` (state changes) for the issues a filter matches, which the
      caller may see, and returns daily or weekly state-type counts for burn-up plus time-in-triage per issue, with
      archived issues when asked. Cached briefly; DB tests for access (private teams, guests) and the counting.
- [ ] **V11 Insights panel v2.** The panel uses V9/V10 in the layout of 6.1: Insights options (Show archived issues,
      Hide issues without priority), full screen, the three-dot menu (Copy link, Export to CSV), then Measure / Slice /
      Segment. Bars for counts and effort, scatter for time measures (clickable percentile guides zoom; a point opens
      the issue), burn-up with weekly/monthly granularity. The table under the chart is linked both ways, and clicking a
      bar, segment, row, column or cell applies a temporary filter chip to the list. Available on team, project, cycle,
      My issues and saved-view pages. The panel's settings live in the URL so "Copy link" reproduces it; the CSV has
      one row per bucket (slice × segment) with the measure. Opens with `Ctrl/⌘+Shift+I`.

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

### E. Timeline

- [ ] **V17 Timeline layout.** "Timeline" in the Display options of the projects list, a team's projects, an
      initiative's projects and saved project views (`?layout=timeline`). Left: the project rows (icon, name, lead),
      grouped like the list with sticky, collapsible group headers. Right: the time axis at week / month / quarter / year,
      a Today line and a "Today" button, horizontal scroll and `←`/`→` to pan. Bars from start to target date with
      status colour and progress fill; a hover card (name, status, health, lead, dates, progress). Virtualised rows.
- [ ] **V18 Editing dates.** Drag a bar to move it, drag its ends to change start or target, draw a bar on an undated
      row (D38). Dates snap to the zoom and keep their resolution (month / quarter / half / year dates stay coarse).
      Changes go through `updateProject`; `⌘/Ctrl+Z` undoes the last drag. Read-only for people who can't edit.
- [ ] **V19 Milestones on bars.** Diamonds at milestone target dates with completion percentage; the next unfinished one
      highlighted; hover card; double-click opens the project's issues filtered to that milestone. Right-click a date on
      the bar → "Add milestone here"; drag diamonds (Shift / multi-select moves several); `⌘/Ctrl+Backspace` deletes.
- [ ] **V20 Dependencies.** Lines from the blocker's target end (or predicted end) to the blocked project's start,
      blue when fine and red when the blocked project starts before its blocker ends. Drag from the handle at a bar's
      end onto another bar to add one (`createProjectDependency`); click a line to open either project or remove it.
      Dragging a project pushes later backlog/planned projects in its chain (`⌘/Ctrl` keeps them, `Shift` moves the
      whole chain) in one undoable change. Filters: has dependencies / blocking / blocked by / violated.
- [ ] **V21 Display options for the timeline.** Zoom, grouping (initiative, team, lead, status, health, none), shown
      properties (milestones, dependencies, lead, members, priority, status, health), completed window, and "Show
      cycles" for a chosen team as shaded bands with cycle numbers. Saved with the view (D33).

### F. Quality

- [ ] **V16 e2e and a ui-verifier pass**: save a filtered team list as a view, edit and favorite it, a teammate sees a
      workspace view but not a personal one; subscribe and get a notification when an issue joins the view; build a
      dashboard with a chart, a metric and a table, filter it, click through to issues; on the timeline, drag a project's
      dates, add a milestone and a dependency and see a violation turn red; desktop and mobile, light and dark.

## 6.5 Suggested order

V1 → V2 → V3 → V4 → V5 → V6 → V7 → V7a → V17 → V18 → V19 → V20 → V21 → V9 → V10 → V10a → V11 → V12 → V13 → V14 → V8 →
V16 → V15

Views first (they're the data source for everything else), then the timeline (a layout of project views, using data
that already exists), then the chart kit and insights, then dashboards on top. The timeline doesn't depend on saved
views, so it can also go first if planning is more urgent.
V8 waits until the server-side evaluator from V1 is settled; V15 is last and can slip to a later batch.

## 6.6 Branches

- `feat/views-core`: V1–V3
- `feat/views-ui`: V4–V7a
- `feat/insights-v2`: V9, V10, V10a, V11
- `feat/dashboards`: V12–V14
- `feat/timeline`: V17–V21
- `feat/view-subscriptions`: V8, then V16
