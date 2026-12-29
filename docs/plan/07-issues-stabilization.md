# Issues: stabilization plan

**Status:** Draft for approval
**Date:** 2026-12-29
**Based on:** the Linear docs on issues (creating issues, issue properties, sub-issues, assigning,
templates, comments, delete and archive, triage, My issues, board, filters, display options, search,
notifications) compared item by item with the code. Phase 1 stays: no AI, agents or integrations.

We stop adding product areas and make issues solid first. Work goes in the order below: bugs that lose
data or break rules, then places where the browser and the server disagree, then the core workflow
Linear users expect, then the remaining features. Each item is one PR-sized change with business-case
tests (see the `write-tests` skill); a bug fix comes with a test that fails without it.

IDs: `IS1`, `IS2`… Each item names where the problem is, so it can be picked up without re-auditing.

---

## Stage 1: bugs that lose data, move the wrong thing or break rules

- [x] **IS1 Team issue move runs twice and moves the wrong issues.** `runTeamIssueMove`
      (`packages/commands/src/teams/team-issue-move.ts`) never claims its run, so a retry (pg-boss
      `expireInSeconds` 3600 + `retryLimit` 3) or a second worker runs the same move at once. Effects:
      `moved` double-counts; an issue moved by hand to a third team meanwhile is pulled into the target;
      issues created after the start are swept too; `finish` races (`failed` can overwrite `done`); the
      dialog shows "Moved 3 of 2" (`move-issues-dialog.tsx:54`, no clamp). Fix: claim the run (advisory
      lock or lease, `finish` only while `running`), move and count in one transaction that requires
      `issue.teamId = run.fromTeamId`, limit to issues that existed at the start.
- [x] **IS2 Comment text is lost when the server refuses it.** `comments.tsx:103-107` clears the editor
      before the server answers; a refusal rolls back the optimistic row and the text is gone. Keep the
      text until the comment is accepted, restore it on refusal.
- [x] **IS3 The comment box shows on archived issues**, which the server refuses ("conflict",
      `comments.ts:111`); with IS2 the comment silently vanishes. Hide it or make the issue read-only.
- [x] **IS4 Archived issues are half read-only.** `updateIssue` refuses them, but `setIssueLabels`,
      `createIssueRelation`, comment edit/delete/resolve (`visibleComment`) and `createReaction` don't
      check `archivedAt`. One rule: an archived issue changes only by being restored.
- [x] **IS5 `deleteReaction` checks almost nothing** (`reactions.ts:66-82`): no `issue.read`, retired
      team or deleted issue check, while `createReaction` has all three.
- [x] **IS6 A triage status can be created through the API and its issues vanish** from every list
      (`createStateSchema` accepts `type: "triage"`; the web hides triage). Refuse it until triage
      (IS54) exists.
- [x] **IS7 Deleting a status can leave a category empty.** `deleteWorkflowState` only keeps "at least
      one status"; with no completed or canceled status the close rules stop silently. Moved issues get
      no `startedAt/completedAt/canceledAt`, history, SLA recompute or close rules. Keep one per
      category and run the same status-change path as `updateIssue`.
- [x] **IS8 Status position and type are looser in the API than in the UI** (`states.ts:30-39`:
      unbounded positions, no uniqueness). Validate them.
- [x] **IS9 New labels can go under archived groups** (`checkParent`, `labels.ts:29-51`).
- [x] **IS10 Moving an issue keeps labels the new team can't use.** Only labels of the old team are
      dropped (`issues.ts:835-838`); labels inherited from an ancestor team stay.
- [x] **IS11 `#` restore in the team archive never fires** (`chordOf` gives `shift+3`, the page registers
      `#`) and would restore the newest item, not the focused one.
- [x] **IS12 Opening an archived issue by its ID shows "Issue not found"** (`useMovedIssue`,
      `issue-page.tsx:148`). Show a read-only archived view with Restore.
- [ ] **IS13 Due date and SLA can both be set.** Applying an SLA (manual or rule) must clear the due
      date, as in Linear.

## Stage 2: browser and server disagree, or rules are unclear

- [ ] **IS14 The status shown on create differs from the one saved.** The composer shows Backlog, the
      server and the optimistic row pick Todo (`create-issue-dialog.tsx:444-446`, `issues.ts:120-126`).
      Decide the default (IS33) and send it explicitly.
- [ ] **IS15 Label pickers offer other teams' labels**, which the server refuses (issue page and create
      dialog pass every workspace label; only the sub-issue composer filters by team).
- [ ] **IS16 Changing team in the create dialog keeps labels and assignee** that don't fit the new team
      (`create-issue-dialog.tsx:237-248`; the sub-issue composer keeps the assignee).
- [ ] **IS17 Sub-issue defaults differ.** The UI copies priority and assignee, the server copies
      neither. Follow Linear: team, priority, project; cycle only in an active status; assignee only if
      you're the parent's assignee or all sub-issues share it; never labels. Same rule on both sides.
- [ ] **IS18 Cross-team parents show the wrong identifier** (built with the child's team key,
      `issue-page.tsx:408, 411, 525, 529, 549, 555`).
- [ ] **IS19 Parent picker** offers grandchildren the server then refuses, and hides other teams' issues
      the server accepts.
- [ ] **IS20 Duplicate: optimistic copy differs from the server copy** (archived labels, unassignable
      assignee, unshared project; `mutations.ts:206-225` vs `copyOf`).
- [ ] **IS21 A cycle moves Backlog to Todo on update but not on create** (`cycleShiftedState`).
- [ ] **IS22 Auto-close parent when all sub-issues are canceled** should cancel the parent (now it stays
      open), and the close rules should also run on team move, status deletion and deleting or archiving
      the last open sub-issue.
- [ ] **IS23 No-op updates still write** `updatedAt` and a sync `U` (`issues.ts:792, 970-983`). Skip
      them; auto-close (IS55) depends on real activity.
- [ ] **IS24 Error codes for refusals.** Removing someone else's reaction returns `not_found` though the
      person can see it; use `forbidden`. A guest writing an initiative document gets one of two codes;
      make it one. Decide and test who may resolve threads (today any guest can resolve anyone's).
- [ ] **IS25 Urgent is not notified when an issue is created as Urgent** (`notify-rules.ts:53-58`).
- [ ] **IS26 Status notifications are noisy:** every change notifies all subscribers. Linear notifies
      completions, cancellations, urgent and blocking changes only.
- [ ] **IS27 A comment @mention doesn't add the person to the thread**, so they miss later replies
      (`threadParticipants` is authors only).
- [ ] **IS28 Drag-and-drop Undo** restores only the patched fields, not what the server did with them
      (cycle auto-add, close rules, SLA). Undo through the server's own previous values.
- [ ] **IS29 Delete has no confirmation and no undo** (`issue-page.tsx:489-502`), while restore loses
      relations and sub-issue links. Add undo (and keep links on restore if possible).
- [ ] **IS30 Small UI fixes:** `(Ctrl+Enter)` caption hard-coded on Mac (`comments.tsx:140`); due date
      colours (today red, within a week orange, hover shows days left); `C` and `Shift+S` are raw key
      listeners outside the shortcut registry (missing from help, `Shift+S` toggles every bell on
      screen); duplicated constants (`TYPE_ORDER` twice, "open types" in six places, `TRASH_DAYS` twice)
      move to `@clyra/domain`.

## Stage 3: the core workflow Linear users expect

- [ ] **IS31 Selection in lists and boards.** Highlight with hover, arrows, J/K; `X`, Shift+click range,
      edge checkbox, Shift+arrows, `Cmd+A`, Esc. Shortcuts `S P A L I Shift+E Shift+D` act on the
      highlighted or selected issues, not only on the open issue page.
- [ ] **IS32 Command menu (`Cmd+K`) and bulk actions.** Every issue property and action for the
      selection, a context menu on right-click, and a bulk toolbar at the bottom. Bulk team move
      (`Cmd+Shift+M`), set parent (`Cmd+Shift+P`), delete (`Cmd+Delete`), subscribe (`Shift+S`).
- [ ] **IS33 Default status per team** ("Make default" on a Backlog or Todo status), used by the composer
      and the server; reorder statuses within a category in settings; status description.
- [ ] **IS34 Move one issue to another team from its page** (team picker in properties and menu), with an
      optimistic result that matches the server (new number, status, labels, cycle).
- [ ] **IS35 Manual ordering.** Drag to reorder in lists and boards writes `sortOrder` (shared by
      everyone); `Alt+Up/Down` one step, `Alt+Shift+Up/Down` to top or bottom; a keyboard status change
      puts the card at the top of its column, a mouse drop where it was dropped.
- [ ] **IS36 Relations shortcuts and flags.** `M R`, `M B`, `M X`; "Create new issue related to…";
      blocked (orange) and blocking (red) flags on rows and cards; a resolved blocker moves under
      Related; mentioning an issue creates a related link; show (not drop) relations to issues outside
      the replica.
- [ ] **IS37 Mark as duplicate.** Reserved Duplicate status (canceled type, not renamable); `M M` merges
      into the canonical issue: moves to Duplicate, moves attachments, banner and sidebar link; a
      canonical issue can't be marked duplicate.
- [ ] **IS38 Filters on team pages.** One filter engine for team pages, My issues and saved views (today
      two, `lib/view.ts` and `view-filter`); `F`; every field and operator (is, is not, includes any/all,
      before/after, today/yesterday, empty); filters in the URL; a filter editor for saved views;
      readable filter chips (today "priority is 1").
- [ ] **IS39 Filter fields still missing:** relations (blocked/blocking/related/duplicate), has
      sub-issues / only sub-issues / top-level, SLA status, content (description and comments),
      added to cycle (planned/after), milestone requires project, includes all.
- [ ] **IS40 Display options per page.** Separate settings for each team page and My issues (today one
      global key); "Set as default for everyone"; groupings team, parent (board), milestone, SLA status;
      group header count or total estimate; show empty groups for every grouping; ordering by link
      count; display properties links and time in status.
- [ ] **IS41 My issues.** Activity tab; Focus grouping (urgent, SLA, blockers, cycle, active, backlog,
      completed); Created ordered by creation date; board layout and filters; `G M`.
- [ ] **IS42 Board shortcuts.** `Cmd+B` toggles list and board; `T` collapses a swimlane; `Space` peeks
      an issue; label and status-type groups accept drops.
- [ ] **IS43 Sub-issues.** `Cmd+Shift+O`; pasting a list of titles creates one each; a sub-issue from
      selected comment text; a highlighted list in the description converts to sub-issues; "Always hide
      completed sub-issues"; per-person sub-issue order.
- [ ] **IS44 Search fixes.** Server hits merged in status-group order, not appended; "load more" (cursor)
      up to 500; description matches labelled as such; words like "mp3" or "es2015" are not issue IDs;
      @user filters assignee or creator; find in view (`Cmd+F`) matches IDs too.

## Stage 4: smaller features still missing

- [ ] **IS45 Composer drafts.** Leaving keeps a local draft; Esc or Close with content asks save or
      discard; saved drafts sync to the account and show on a Drafts page (deleted after 6 months);
      unsent comments kept as drafts too.
- [ ] **IS46 "Create more" keeps the values just used**; `Cmd+Shift+Enter`; preference to assign yourself
      to issues you create.
- [ ] **IS47 Description history** with restore, as documents already have.
- [ ] **IS48 Estimates per team:** scale (exponential, fibonacci, linear, t-shirt), extended scale,
      allow zero, unestimated counts as 1; sub-teams inherit (the `inheritEstimates` flag exists but has
      nothing to inherit); `Shift+E`.
- [ ] **IS49 Labels:** multi-select groups; `Group/Label` syntax when creating; 250-per-group cap;
      reserved names refused (assignee, cycle, effort, estimate, hours, priority, project, state,
      status); move a label to the workspace or another team; same-named team labels act as one in
      multi-team filters and search; offer to merge team labels into a new workspace label.
- [ ] **IS50 Issue from selected text** (formatting bar) and "copy pre-filled create URL"; new-issue URL
      `/team/<key>/new?title=…&priority=…` with the Linear parameters.
- [ ] **IS51 Comments:** `Cmd+Shift+A` to attach; files on document comments; files belong to the comment
      (deleting a comment removes them); resolving from a reply highlights that reply; thread
      subscriptions; inline comments on issue descriptions (`Cmd+Alt+M`, as documents have).
- [ ] **IS52 SLA rules like Linear:** apply on create and update only (today rules are re-applied to all
      open issues, locking them in one transaction); fields status, assignee, creator, project status,
      initiative; custom durations; workspace time zone for business days; statuses low/medium/high
      risk with yellow; achieved and failed kept after closing, with completion time; SLA status filter;
      warning 24 hours before breach to all subscribers; manual SLA deadline set by the server.

## Stage 5: larger features

- [ ] **IS53 Issue templates.** Workspace and team templates (sub-teams get the parent's) setting team,
      status, priority, assignee, project, labels, estimate, sub-issues and description with
      placeholders; `Alt+C`; default template per team for members and non-members; sub-issue from
      template; filter by template. Form templates with required fields come after.
- [ ] **IS54 Triage.** Team switch adds a Triage status and a triage inbox in the sidebar; issues from
      non-members go there; Accept (1), Decline (2, optional comment), Duplicate (3 / `M M`), Snooze
      (`H`, until a time or new activity, for everyone); optionally require a priority to accept; moving
      into a triage team as an outsider lands in Triage. Responsibility rotation and triage rules after.
- [ ] **IS55 Auto-close and auto-archive** (team rules and a daily job): close after N months without
      activity, not while in an active cycle or unfinished project, delayed by a future due date, an
      active SLA or open sub-issues; archive closed issues after the period (parents and sub-issues
      together), notify the creator; history entries for both. Linear has no manual archive; decide if
      we keep ours.
- [ ] **IS56 Recurring issues:** make recurring from the composer or an existing issue, list in team
      settings, the next one created the day after the due date at 00:01 in the team's time zone.
- [ ] **IS57 Email notifications:** digest of unread notifications (skipped when already read) and
      immediate mode, using the existing preferences; due-date notifications; view subscriptions that
      actually notify (stored today, never sent); keep the inbox cap but archive instead of deleting.
- [ ] **IS58 Convert a parent issue into a project.**
- [ ] **IS59 Team archive:** archived projects and documents, paging past 200 items.

## Not in this plan

AI and agents (Triage Intelligence, delegation, AI filters and summaries, automations), Slack,
Intercom, Zendesk, Front, Salesforce, Sentry and Git integrations, Asks, email intake, customer
requests, custom emoji, desktop and mobile push. These stay for later phases or their own plans.
