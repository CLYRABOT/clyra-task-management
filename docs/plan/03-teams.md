# Clyra Linear-parity backlog: Batch 3, teams

**Status:** Draft for founder review
**Date:** 2026-12-24
**Part of:** the [Linear-parity backlog](02-linear-parity.md). The same rules apply: stable task IDs, the definition of done,
and ticking boxes when a task is finished.

Sources: [teams](https://linear.app/docs/teams) · [private teams](https://linear.app/docs/private-teams) ·
[sub-teams](https://linear.app/docs/sub-teams) · [default team pages](https://linear.app/docs/default-team-pages)

---

## 3.1 What Linear does (summary of the four pages)

**Teams**

- A workspace has one or more teams, and creating a workspace creates a first team.
- An issue belongs to exactly one team. A project can belong to one team or many. Cycles and workflows (statuses) are
  per team.
- Labels are team or workspace scoped. Templates and PR automations are per team but can be copied to another team.
- Anyone can create issues in, and be assigned issues from, any **public** team without joining. Joining only puts the
  team in your sidebar.
- **Exploring:** opening a team you haven't joined shows it under a temporary "Exploring" sidebar section.
- **Creation:** from Settings → "Your teams" → "+ Join or create a team", or from Administration → Teams. Options: "Copy
  team settings from…" and "Make team private". Admins can "Restrict team creation" to admins only.
- **Joining:** use the team's `···` menu → "Join team" / "Leave team…". Self-joining can be restricted, and then someone
  who manages members has to add you. Admins can add anyone from Members.
- **Team settings sections:**
  - General: name, identifier, timezone, estimates, email intake, detailed history.
  - Members.
  - Access & permissions: who can do what, visibility, and issue sharing (Enterprise).
  - Team hierarchy.
  - Issues: labels, statuses, estimates, recurring, email intake, rules.
  - Projects: labels, statuses.
  - Workflows: templates, triage, cycles, Slack.
  - AI & agents.
  - Danger zone: leave, retire, delete.
- **Retire a team:**
  - Retiring asks what to do with active and backlog issues, and with any sub-teams.
  - The team becomes read-only, with settings locked and its issues view-only.
  - Projects linked only to retired teams become read-only.
  - The team disappears from the sidebar. "Restore team" undoes it at any time.
- **Delete a team:** deletes its issues, with a 30-day grace period. Restore it from Settings → Teams → "Recently deleted".
  Before deleting, the page suggests making the team private, exporting, or moving its issues.
- **Team limits** (Free 2, Basic 5) don't apply to a self-hosted product.

**Private teams** (Linear: Business+)

- Only members see the team, its issues, and its name.
- Workspace owners, admins, and **team owners** can change visibility. The creator, or whoever converts a team to private,
  becomes its **team owner**. Team owners invite members and promote other owners.
- Making a team private **unassigns non-members** from its issues and **unsubscribes non-members**.
- Members can leave but can't rejoin without an invitation. Admins see every private team in Administration → Teams and
  can add themselves after a warning.
- **Projects:**
  - A project shared between a public team and a private team shows the private team's issues and team link only to that
    team's members.
  - Removing every public team from a project makes the project private.
  - Initiatives show a private team's projects only to that team's members.
- File URLs are authorized at workspace level, not team level.
- The API, webhooks, and integrations can expose private titles to anyone who has access.
- **Issue sharing** (Enterprise): share one issue and its sub-issue tree with a non-member. The person it's shared with
  can edit most fields but can't see the team, project, or cycle. Shared issues appear under My issues → "Shared".

**Sub-teams** (Linear: Business+; more than one level is Enterprise, up to 5 levels)

- Set in Team settings → "Team hierarchy", either at creation or by converting an existing team. Conversion runs a
  conflicts wizard that normalises statuses and resolves duplicate labels.
- Sub-team members must also be parent members, except guests.
- **Inheritance:**
  - Statuses: optional.
  - Estimates: optional.
  - **Cycles are forced** when the parent has a schedule. The sub-team's current cycle closes and its upcoming issues move
    to the nearest parent cycle.
- **Accessible but not inherited:** parent and workspace labels and templates. Parent views include sub-team issues.
- **Independent:** timezone, recurring issues, Git automations, Slack.
- **Under a private parent**, a sub-team is either **Restricted** (the default: parent members can see it and join) or
  **Private** (invite only).
- **Un-nesting:** inherited items that aren't in use are dropped, and items in use become team-owned copies.

**Default team pages**

- **Team home:** Overview (pinned docs, links, issues, and projects; members; shortcuts), Documents, and Members.
- **Issues** shows everything not archived or deleted.
- **Active** shows unstarted and started issues (`G` `A`).
- **Backlog** shows issues in the backlog category (`G` `B`). Moving an issue into a cycle makes it Todo, and a cycle
  setting can send issues moved out of a cycle back to Backlog.
- **Archive** (team `···` → "Open archives…", `G` `X`) holds archived issues, cycles, and projects, plus recently deleted
  items (purged after 30 days). An item must be restored before it can be edited.
- **Cycles:** current, upcoming, and past cycles. **Projects:** the team's projects. **Views:** team and workspace views.
  **Triage:** shown only when enabled.
- `O` `T` opens a team picker.

## 3.2 What Clyra has today

| Area            | State                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team model      | `team`: name, key, icon, colour, `private`, timezone, cycle settings, `autoCloseParent/Children`. **No** parent, owner role, retired/deleted state, or estimate config |
| Membership      | `team_member` (no role). `addTeamMember` / `removeTeamMember` commands                                                                                                 |
| Policy          | `policy.ts`: members see public teams; private teams and guests need a `team_member` row; admins manage any team. `team.create` is any non-guest; nothing restricts it |
| Sync            | `teamRowGroups`: a private team's row is only in `team:` groups. Group changes are emitted on membership changes                                                       |
| Team pages      | Sidebar `TeamNav`: Issues, Active, Backlog, Cycles, Projects, Team settings. Lists **every visible team**, not only joined ones                                        |
| Team settings   | Cycles and sub-issue toggles (`features/teams/pages/team-settings-page.tsx`). Batch 2 N8 moves it into settings mode                                                   |
| Moving issues   | `updateIssue` accepts `teamId`, and `issue_alias` keeps old identifiers resolving                                                                                      |
| Archive / trash | `issue.archived_at` / `deleted_at` exist. The M2 "Trash and restore" item is open                                                                                      |
| Views / triage  | M3 views and M2 triage are not built                                                                                                                                   |

## 3.3 Decisions for the founder

| #   | Question                                                                   | Proposal                                                                                                                                                | Blocks  |
| --- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| D13 | Private teams are Business+ in Linear. Clyra already has them in Community | **Keep them in Community**                                                                                                                              | —       |
| D14 | Sub-teams: which edition and how deep?                                     | **Community with one level** (parent → sub-team). Deeper nesting (up to 5) in `ee/`. Code supports N levels from day one, capped by a capability        | T20–T25 |
| D15 | Issue sharing from private teams                                           | `ee/` (Enterprise), after E0. Specified here, built later                                                                                               | T26     |
| D16 | Team limits                                                                | None                                                                                                                                                    | —       |
| D17 | Can workspace owners/admins read private team issues without joining?      | **No.** They see the team in Administration → Teams and can manage settings, but must add themselves (with a warning and an audit entry) to read issues | T6      |
| D18 | Changing a team's key (identifier)                                         | Allowed for team owners and admins. Old identifiers keep resolving through `issue_alias`, and the prior key is reserved so it can't be reused           | T3      |
| D19 | Delete: hard-delete issues after 30 days?                                  | Yes. A `maintenance.prune` job purges after 30 days, and restore is possible within the window. The data export task (M4) links from the delete dialog  | T10     |

## 3.4 Tasks

### A. Membership, owners, and permissions

- [x] **T1 Team owner role.**
  - Add `team_member.role` enum (`owner`, `member`) with default `member`, via the `db-migration` skill. Backfill the
    creator of each team as owner. If the creator is unknown, the earliest member becomes owner.
  - Policy: `team.manage` = workspace admin **or** team owner. Plain team members keep only day-to-day actions (labels,
    states), controlled by T2.
  - Commands: `setTeamMemberRole`. A team must always keep at least one owner. `toSyncedTeamMember` carries the role.
- [x] **T2 Team access and permissions settings.** New team columns:
  - `join_policy` (`open` | `invite`): can workspace members self-join? Default `open` for public teams; private teams
    are always `invite`.
  - `member_manage` (`owners` | `members`): who can add or remove team members. Default `members`.
  - `settings_manage` (`owners` | `members`): who can change workflow, labels, and cycles. Default `members`.
  - The policy engine reads these settings. Unit-test the full matrix for workspace role × team role × setting.
- [x] **T3 Team general settings.** Edit name, key (D18; Zod `teamKeySchema`, unique per workspace, previous keys
      reserved in a `team_key_alias` table), icon, colour, and timezone. Write an audit entry for each change. Key
      changes rewrite identifiers on future issues only; existing issues get an alias row so old links keep working.
      _Done as:_ identifiers are computed, so every issue takes the new key at once; previous keys live in `team.previous_keys`
      and keep resolving (API and client) and can't be taken by another team.
- [x] **T4 Join and leave.**
  - Commands `joinTeam` (allowed only when `join_policy = open` and the team is public; guests never) and `leaveTeam`
    (refused for the last owner).
  - The team `···` menu in the sidebar gets "Join team", "Leave team…", "Team settings", and "Open archives…".
    _Done as:_ the sidebar lists only your teams; a team you aren't on shows "Join team" on its page. "Open
    archives…" waits for T11 (retire).
  - Settings → "Your teams" gets a "Join or create a team" screen that lists public teams you haven't joined, with Join
    buttons and a search box.
- [x] **T5 Restrict team creation.** Workspace setting `team_creation` (`members` | `admins`), stored in the workspace
      settings store from W1. The `team.create` policy reads it. The UI hides "Create team" when it isn't allowed.
      _Done as:_ stored in `workspace.features` (every member reads it from /me, unlike security settings), set
      under Settings → Security; `canCreateTeam` in the domain is the one rule for the command and the UI.
- [x] **T6 Administration → Teams page** (extends the Batch 2 Teams page).
  - Admins see **all** teams, private ones included, with columns for member count, issue count, visibility, owners,
    and created date.
  - Row menu: Open settings, Add me to the team (warning dialog plus audit entry, D17), Retire, Delete.
  - A "Recently deleted" tab (T10).
  - _Done as:_ `GET /admin/teams` lists every team with counts and owners. A private team the admin isn't on
    isn't in their replica, so its settings open after "Add me to the team" (audited as `team.admin_joined`);
    the server already lets admins change its settings. Retire, Delete and "Recently deleted" arrive with T10/T11.

### B. Private teams, done properly

- [x] **T7 Make private / make public command** (`setTeamVisibility`; workspace owners, admins, and team owners), all in
      one transaction:
  - Switch the row's sync groups. Removed viewers get a group change so their replicas drop the team.
  - **Unassign non-members** from the team's issues and **unsubscribe** non-members. Record both in issue history.
  - The person converting to private becomes team owner if they aren't one already.
  - Emit `team.visibility_changed`, which the outbox fans out, with an audit entry.
  - Tests: a non-member's open session loses the team live; assignee and subscriber cleanup; search and API visibility.
  - _Done as:_ `PUT /teams/:id/visibility`, a "Visibility" section on the team's Access page. Going private also
    makes the team invite-only; going public keeps it invite-only until an owner opens it again.
- [x] **T8 Private teams in projects and initiatives.**
  - A project's team chips, its issues, and initiative rollups show private teams only to their members. The project
    counts are computed per viewer.
  - Removing the last public team from a project leaves it visible only to the private team's members. The policy already
    gives this (`project.read` = any visible team); add an integration test that proves it.
  - _Done as:_ chips, counts and rollups already come from each viewer's replica, which holds no hidden team.
    New: editing a project's teams keeps the teams the editor can't see (their picker doesn't list them).
- [x] **T9 Mentions and pickers.** Assignee and mention pickers on a private team's issues only offer team members, and
      the command rejects assigning a non-member with `CommandError("forbidden", …, "assigneeId")`.
      Rule for public teams: anyone in the workspace can be assigned (no change).

### C. Lifecycle: retire, delete, restore

- [x] **T10 Delete and restore a team.**
  - Add `team.deleted_at`. `deleteTeam` (workspace admins or team owners) soft-deletes it, which hides the team, its
    issues, cycles, and team labels from every surface and sync. Confirmation requires typing the team key.
  - `restoreTeam` works within 30 days, from Administration → Teams → Recently deleted.
  - The prune job purges after 30 days (D19).
  - A workspace must always keep one active team.
  - Done: access (`loadActor`) ignores deleted teams, so every surface and the sync replicas drop them through group changes; Delete lives in the team settings Danger zone and Restore under Administration → Teams → Recently deleted. A project shared only with a purged team is left with no teams and stays hidden.
- [x] **T11 Retire and restore a team.**
  - Add `team.retired_at`. The retire wizard: choose what happens to active and backlog issues (move them to another team,
    which reassigns identifiers via aliases, or cancel them), and re-parent or retire any sub-teams.
  - While retired, every command that writes to the team or its issues returns `CommandError("conflict", "Team is retired")`.
    Projects whose teams are **all** retired become read-only too.
  - The team is hidden from the sidebar and pickers but reachable through links and search. Show a banner saying "This
    team is retired", with a "Restore team" button for owners and admins.
  - Done: `authorize` refuses writes on a retired team with `conflict` (`can` too, so rich-text editing turns off); membership changes and delete still work. The retire dialog cancels or keeps open issues, or sends you to Move all issues first. Sub-team handling waits for T20.
- [x] **T12 Move all issues to another team** (used by T10 and T11, and also offered as its own Danger-zone action). A
      batch job with progress. Each issue gets a new identifier plus an alias. Map states by type, and labels by name, or
      drop the label.
  - Done: a `team.move_issues` job moves issues through `updateIssue` as the requester, with progress in `team_issue_move`; moving a single issue now also maps team labels by name. Someone who can't be assigned in the new team leaves the issue unassigned. The web app resolves old identifiers through the server (`resolve-issue`) and redirects.

### D. Team pages and navigation

- [x] **T13 Sidebar: joined teams and Exploring.** "Your teams" shows only teams you're a member of, ordered by a per-user
      drag order stored in preferences. Opening a public team you haven't joined adds it to a temporary "Exploring"
      section (local, cleared on reload) with a Join button.
- [x] **T14 Team home page** (`/$workspace/team/$teamKey`, which today goes straight to issues). Tabs:
  - **Overview:** description, pinned resources (links, issues, projects, and documents later), member avatars, and quick
    links to Issues, Projects, Cycles, Triage, Views, and Settings. Pin and unpin through commands on a `team_resource`
    table synced to `team:`.
  - **Members:** list with roles, plus Add and Remove when allowed.
  - **Documents:** added when documents exist (a later batch).
  - Done: the home page has Overview (an editable description, pinned links, issues and projects, member avatars, and quick links to Issues, Projects, Cycles and Settings) and Members tabs. Triage and Views links wait for those features. Members are added and removed in team settings. Team settings now open on an overview of every area with its current value; General moved to `settings/teams/$teamKey/general`.
- [x] **T15 Default pages and their filters.** Write each default page as a filter AST constant in `@clyra/domain`, so
      the M3 views engine reuses it: Issues (not archived or deleted, all state types), Active (unstarted + started),
      Backlog (backlog type). Add a "Backlog" state group setting so teams can have more than one backlog state ("Icebox").
      _Done as:_ `filter.ts` in the domain: the AST (Zod), `evaluateFilter`, `DEFAULT_TEAM_VIEWS`; the team pages and
      the filter bar run through it. Several backlog-type statuses already worked (Workflow → "Add backlog status").
- [x] **T16 Archive page** (team `···` → "Open archives…", `G` `X`). Lists archived issues, cycles, and projects, plus
      recently deleted issues and projects, with Restore (`#`). Archived items are read-only until restored. Merge this
      with the M2 "Trash and restore" item.
      _Done as:_ `/team/KEY/archive` lists archived issues, completed cycles and issues and projects deleted in the
      last 30 days, each with Restore (`#` restores the first). "Archive issue" is in the issue `···` menu; archived
      issues refuse edits and comments. The prune job purges deleted items after 30 days. Projects have no archived
      state of their own yet, so only deleted projects are listed.
- [x] **T17 Cycle ↔ backlog rule.** A team setting: "Issues moved out of a cycle go to Backlog". Moving an issue into a
      cycle moves a backlog issue to the first unstarted state. Both happen in the cycle commands and are covered by tests.
      _Done as:_ the cycle settings dialog has the switch (off by default). updateIssue applies both rules when the
      cycle changes and no status is given; an explicit status wins. Moving into a cycle always leaves Backlog.
- [x] **T18 Shortcuts** (on K1 from Batch 2): `G` `A` Active, `G` `B` Backlog, `G` `X` Archive, `G` `C` Cycles of the current
      team, `O` `T` team picker. Add palette entries for each.
      _Done as:_ G A, G B, G C and O T (your teams first). G X opens the archive page (T16). There is no
      command palette yet; the shortcuts are in the registry, so a palette or help sheet lists them when added.
- [x] **T19 Copy settings at creation.** "Copy settings from…" in the create-team dialog copies states, team labels,
      cycle settings, estimate settings, and templates (once they exist).
      _Done as:_ the create page (Linear layout) also sets icon from the app set, access (public/private) and time
      zone. Copies statuses, team labels with their groups, cycle and sub-issue rules, and permission settings.

### E. Sub-teams (D14)

- [x] **T20 Hierarchy model.**
  - Add `team.parent_id` (self-referencing). Depth is capped by a capability: Community allows 1, `ee/` allows 5. Cycles
    are refused in a domain check.
  - Membership rule: a sub-team member must be a parent member (guests excepted), checked in `addTeamMember`. Leaving a
    parent removes you from its sub-teams.
  - _Done as:_ `team.parent_id` (set null on purge) and a pure `teamParentProblem` in `@clyra/domain` (self, loops,
    depth). Depth comes from `capabilities().maxTeamDepth` in commands (Community 1; `setCapabilities` raises it, max 5).
    `createTeam({ parentId })` needs the creator on the parent; `setTeamParent` (POST `/teams/:id/parent`) needs the
    team's non-guest members on the parent. Invites naming a sub-team also join its parents. A parent with live
    sub-teams can't be deleted or retired. No UI yet (T25).
- [x] **T21 Visibility under a private parent.** A sub-team `access` setting (`restricted` | `private`): restricted
      means parent members can see the sub-team and join it. Under a private parent, only these two values are allowed.
      Update `loadActor` and `teamRowGroups` and add policy tests.
      _Done as:_ `team.sub_access` (default `private`), used only by private sub-teams. `loadActor` adds
      restricted sub-teams for non-guest parent members, and `joinTeam` lets them join. Joining or leaving the parent
      regroups those people. `setTeamSubAccess` (POST `/teams/:id/sub-access`) regroups everyone. A sub-team created under a
      private parent is private, can't be made public or moved under one while public, and a parent with public
      sub-teams can't go private. `teamRowGroups` needed no change: the team's own group reaches whoever sees it.
- [x] **T22 Inheritance.**
  - `inherit_states` and `inherit_estimates` flags. An "effective team" helper decides where states, estimates, and the
    cycle schedule come from.
  - When the parent has cycles, sub-teams **must** follow the parent's schedule, and their issues use the parent's cycle
    rows.
  - Labels and templates are offered from the sub-team, parent, and workspace scopes.
  - Parent team views (Issues, Active, Backlog, Cycles) include sub-team issues, with a "Show sub-team issues" display
    toggle that is on by default.
  - _Done as:_ `statesTeamId` / `cyclesTeamId` in `@clyra/domain` are the effective-team rule for both server and web.
    `setTeamInheritance` (POST `/teams/:id/inheritance`) moves issues to the same kind of status when states switch.
    Un-nesting resets the flags and maps issues back. Issues of a sub-team under a parent that runs cycles use the parent's
    cycles (rollover brings them along, and the sub-team can't enable its own). Labels come from the team, its
    ancestors and the workspace. The team issues views take "Show sub-team issues" from Display, with sub-team states as
    extra columns. Known gaps: `inherit_estimates` is stored but teams have no estimate settings yet; templates don't
    exist yet; a guest on a sub-team without parent access doesn't receive the parent's states or cycles.
- [x] **T23 Convert into a sub-team (wizard).** Pick a parent, then step through conflicts: map each state to a parent
      state if `inherit_states` is on, merge or rename duplicate labels, and merge cycles (past cycles stay, the current
      one closes, and upcoming issues move to the nearest parent cycle). The server dry-runs first and the UI shows the
      plan before applying it in one transaction.
      _Done as:_ GET `/teams/:id/convert-plan?parentId=` (`planSubTeamConversion`, read-only) lists blockers (depth,
      loops, a public team under a private parent), members missing from the parent, each status with a suggested parent
      status, team labels named like the parent's, and the open cycles plus the parent cycle that takes their work.
      POST `/teams/:id/convert` (`convertToSubTeam`) re-plans under the tree lock and applies the choices in one
      transaction: - adds the missing members to the parent; - sets the parent and inheritance, and maps statuses; - merges duplicate labels, or keeps both with " (KEY)" added to the name; - closes the current cycle and drops upcoming ones, sending unfinished work to the parent's cycle (`foldTeamCycles`).
      Picking a parent for a top-level team in Team hierarchy opens the wizard.
- [x] **T24 Un-nest.** "No parent team" + warning. Inherited states and labels that the sub-team uses become team-owned
      copies, and unused ones are dropped. Its issues remap to the copies.
      _Done as:_ choosing "No parent team" opens a warning that lists what changes. `setTeamParent` then: - resets inheritance and maps issues back to the team's own statuses by kind (a sub-team keeps its own status rows,
      so it needs no status copies); - copies parent labels that its issues use into team labels, reusing a team label with the same name, and relinks
      the issues; - takes unfinished issues out of cycles that are no longer on its schedule; completed cycles keep their history.
      Unused parent labels are never copied. The same clean-up runs when a team moves to another parent.
- [x] **T25 Hierarchy UI.** "Team hierarchy" section in team settings. The sidebar nests sub-teams under their parent,
      the create-team dialog gets a "Parent team" picker, and the Administration → Teams list shows the tree.
      _Done as:_ the team settings overview has a "Team hierarchy" group: a parent picker that offers only valid parents,
      a "Use the parent's statuses" switch, "Visible to <parent> members" for private sub-teams, and the sub-team list.
      The create-team page offers parents you're on, and a private parent makes the new team private. The sidebar nests
      sub-teams under their parent, and Administration → Teams indents them under theirs. The spec in
      `e2e/sub-teams.spec.ts` is written but hasn't been run.

### F. Enterprise (`ee/`, after E0)

- [ ] **T26 Issue sharing from private teams** (D15).
  - Settings: Access & permissions → "Issue sharing" (enable it, and choose who may share: owners or members).
  - A `share` action in the issue `···` menu and the palette. An `issue_share` row grants a user access to that issue and
    its sub-issue tree.
  - The person it's shared with can edit most fields but not see the team, project, cycle, or milestone, and can't
    re-share.
  - A banner says who the issue is shared with. My issues gets a "Shared" tab. Sharing sends an inbox notification.
  - The policy gets a per-issue grant path, and sync uses a `user:` group for shared issues.

### G. Quality

- [ ] **T27 e2e** (`e2e/teams.spec.ts`):
  - Create a team, both public and private.
  - Join and leave.
  - Make a team private while a second browser is open as a non-member, and check the team disappears live.
  - Retire, check writes are blocked, then restore.
  - Delete, then restore from Recently deleted.
  - Change the key and check the old link still opens the issue.
  - Sub-team: create it, check the parent view shows its issues, then un-nest.

## 3.5 Suggested order

T1 → T2 → T3 → T4 → T5 → T6 → T7 → T9 → T8 → T13 → T15 → T18 → T14 → T10 → T12 → T11 → T16 → T17 → T19 →
T20 → T21 → T22 → T25 → T23 → T24 → T27 (T26 with Enterprise work)
