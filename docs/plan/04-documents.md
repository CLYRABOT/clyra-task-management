# Clyra Linear-parity backlog: Batch 4, documents

**Status:** Draft for founder review. Scope decisions D20–D23 are confirmed.
**Date:** 2026-12-25
**Part of:** the [Linear-parity backlog](02-linear-parity.md). The same rules apply: stable task IDs, the definition of done,
and ticking boxes when a task is finished.
**Scheduled:** after Batch 3 ([teams](03-teams.md)). Several tasks build on team owners, team access settings and the
team home page from that batch.

Sources: [documents](https://linear.app/docs/documents) and the [editor guide](https://linear.app/docs/editor), plus the
founder's screenshots of the Documents page, its filter and display menus, the document page, the Share popover, the
subscribers popover, the document `···` menu, and the Documents page `···` menu.

---

## 4.1 What Linear does

**Where documents live**

- **Personal:** Sidebar → Documents → "My documents". These are private to you until you share them. Documents shared with
  you are listed under "Shared with me".
- **Workspace:** company-wide material such as policies and onboarding guides.
- **Team:** use `+` on the team home page. They're listed in the team home's Documents tab.
- **Project or initiative:** use `+` on the Overview tab, where they're also listed.
- **Issue:** use "Create document" in the issue's `···` menu.

**Documents page** (screenshots)

- Header: "Documents", a `···` menu with "View recently deleted documents", and "+ New document" on the right.
- Tabs: Recent, My documents, Shared with me. Recent shows documents you worked on or that were shared with you.
- **Filter menu:** "Add Filter…" (shortcut `F`), Advanced filter, Team, Creator, Owner, Visibility, Project, Initiative,
  Issue, and Dates.
- **Display options:** "Show viewed documents" (on by default) and "Show non-matching parent documents".
- Empty state: an illustration, the tab name, a one-line explanation, and a "New document" button.

**Document page** (screenshots)

- **Header:** breadcrumbs (container › parents › title), then a star and a `···` menu. On the right: Share (with a lock icon
  while private), copy link, and a bell.
- **Body:** a page icon, the title ("New document" as placeholder), a "Created just now" byline with the author's avatar,
  and "+ Add page" beside the title. Sub-pages are listed under the title.
- **`···` menu:**
  - Move to `⇧P` ›, Add document page
  - Rename… `⇧R`, Duplicate, Share…, Copy ›
  - Pin to your Documents page, Favorite `Alt F`, Remind me `⇧H` ›
  - Show document history, Show author names `⇧A`, Download ›
  - Delete
- **Share popover:**
  - "Add people…" search.
  - People with access, each with a role (the owner shows "Owner").
  - General access: "Anyone in the workspace with the link", set to No access, Can view or Can edit.
  - The container switch, which shows "Private documents ▾" for personal documents.
  - Copy link.
- **Bell:** a popover listing subscribers with checkboxes. Creators are subscribed automatically. Subscribers hear about
  comments, replies and significant changes.

**Nesting**

- "Add page" or `/page` creates a sub-page. Nesting goes up to **5 levels**, counting the top level.
- To move a document, use "Set parent document…". "Remove from parent document" brings it back to the top level.
- New pages **inherit the parent's owner and sharing**, whoever creates them. Moving a document can change who has access.

**Sharing**

- **Invite people:** workspace members and guests. Invitees can edit by default, and that can be changed.
- **Move into a team or project:** done from Share. Everyone who can see that team or project gets access, guests included.
  On a public team, everyone can edit by default. Guests can't make documents they don't own public, or manage their sharing.
- **Return to private:** move the document back to "My documents". Invitees and team or project members lose access.
- **Workspace link:** a personal document, or one in a private team, can be opened by workspace members who have the
  link. The team setting "Who can share workspace links" controls this. Turning link sharing off for a private team makes
  existing links stop working.
- **Public link:** "Anyone with the link" → View. Viewers need no account, and pages aren't indexed by search engines.
  - Only documents every workspace member can see may be published, so personal and private-team documents can't be.
  - The policy lives in Settings → Documents → Document sharing. By default editors may publish team documents and only
    admins may publish workspace documents. A per-team policy can be stricter.
  - The document keeps the same URL when published. Nested pages become public too, including pages added later.
  - Revoking makes the link stop working. Publishing again reuses the same URL.
  - Settings has a list of all public links.

**Editing**

- `/` commands, including page, collapsible section, date and table. Changes save automatically and edits appear live.
- **Version history:** browse and restore earlier versions.
- **"Show author names":** shows who wrote each part.
- **Copy link to a heading:** opening the link scrolls to that section.
- **Inline comments:** select text and comment, or press `⌘⌥M`. Comments have replies and resolve, plus "Show resolved
  comments". Duplicating a document doesn't copy its comment threads.
- **`@` references:** link a document from other documents, issue descriptions and comments.
- **Templates:** made in workspace or team settings, and picked when creating a document in a project or issue.

**Not for Clyra now:** importing through Linear Agent and MCP connectors (AI is Phase 2), agent edits (`⌘J`), public
document plan limits (D16: no limits), and "Report page" for public documents.

## 4.2 What Clyra has today

| Area            | State                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rich text       | `rich_doc` holds Yjs state, named `<kind>:<id>:<field>`. Collab (Hocuspocus) loads and saves it through commands. A worker writes a markdown copy onto the parent row |
| Editor          | Tiptap: tables (with row and column controls), collapsible sections (`details`), math, images and files, mentions, emoji, slash commands, code blocks and highlights  |
| Comments        | Issue comments only (`comment.issue_id`), one level of threads with resolve. They aren't anchored to text                                                             |
| Personal data   | `favorite` (a kind enum), `subscription`, `notification`, all synced to `user:` (ADR-0011). Reminders are notifications plan branch 4, **not built**                  |
| Search          | Search page and index (S1–S6). Its Documents tab is waiting for documents                                                                                             |
| Team home       | Not built. Batch 3 T14 leaves a placeholder for the Documents tab                                                                                                     |
| Design non-goal | "No general-purpose wiki; documents stay attached to projects" (system design §1.2). **D20 revises this**                                                             |

## 4.3 Decisions

| #   | Question                          | Decision                                                                                                                                                                                                                                                                                                  |
| --- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D20 | Scope                             | **Full Linear model** (confirmed): personal, workspace, team, project, initiative and issue documents, with nesting up to 5 levels. New ADR-0013 revises the §1.2 non-goal: documents are organised by work, not a free-form wiki                                                                         |
| D21 | Public publishing                 | **Core, controlled by admins** (confirmed). Off for workspace documents unless an admin allows it. Settings → Documents → Document sharing has the policy and the list of public links                                                                                                                    |
| D22 | Import                            | **Markdown import and export** (confirmed): `.md` files, or a `.zip` whose folders become nested pages. Download as Markdown (with sub-pages as a zip) and as PDF. Importing through an agent waits for Phase 2                                                                                           |
| D23 | Order                             | **After Batch 3** (confirmed)                                                                                                                                                                                                                                                                             |
| D24 | Where access lives in a tree      | **On the root document.** Container, owner, direct members and link access are stored on the root. Each page stores `root_id` and resolves access through it. Moving a subtree rewrites `root_id` in one transaction                                                                                      |
| D25 | Workspace documents in the UI     | A fourth tab, **Workspace**, on the Documents page. Clyra has no workspace home yet. The tab can move there once one exists                                                                                                                                                                               |
| D26 | Where inline comment anchors live | **A `commentThread` mark inside the Yjs document**, carrying the thread id. The anchor moves with edits and collaborators, and deleting the text orphans the thread, which then shows as "on deleted text"                                                                                                |
| D27 | Version history storage           | `rich_doc_version` snapshots: the collab service takes one after 5 minutes of idle following edits, and at most one every 30 minutes while editing continues. Kept for 1 year, with the last 50 always kept. Restoring writes the old content back as a new edit, so it is undoable and syncs to everyone |
| D28 | Who can open a document by link   | Active workspace members only, never guests (as in Linear). Opening a document by link records a `document_view`, and that row adds the document to the viewer's sync                                                                                                                                     |

## 4.4 Tasks

### A. Foundation

- [x] **DOC1 ADR-0013 "Documents"** (`adr` skill). Records D20, D24, D26 and D27. Update the system design's §1.2 non-goal
      and the ER diagram (DOCUMENT can belong to a workspace, team, project, initiative or issue, or be personal).
- [x] **DOC2 Schema** (`db-migration` skill, additive only):
  - **`document`:**
    - Identity and tree: id, workspace_id, title, icon (emoji or null), `parent_id` (self FK), `root_id`, `depth` (1–5),
      `sort_order` (fractional rank, as issues use).
    - Container, all on the root: `container` enum (`personal` · `workspace` · `team` · `project` · `initiative` ·
      `issue`), with nullable team_id, project_id, initiative_id and issue_id. A CHECK enforces that the container
      matches which FK is set.
    - Access, also on the root: owner_id, `link_access` (`none` · `view` · `edit`), `public_access` (`none` · `view`),
      published_at, published_by.
    - Housekeeping: creator_id, `content_md` (the derived markdown copy), last_edited_at, last_edited_by, deleted_at,
      deleted_by, created_at, updated_at.
  - **`document_member`:** document_id (a root), principal_id, role (`editor` · `viewer`), added_by, created_at. Unique
    on (document, principal).
  - **`document_view`:** user_id, document_id, viewed_at, plus a `via_link` flag. Primary key (user, document). Synced to
    `user:`. It feeds the Recent tab and "Show viewed documents".
  - **`document_pin`:** user_id, document_id, sort_order. Synced to `user:`.
  - Extensions to existing tables:
    - Add `document` to `favorite_kind` (enum expand), plus `favorite.document_id`.
    - Add `subscription.document_id`, and widen its CHECK.
    - Add `notification.document_id`.
  - The body is stored as `rich_doc` `document:<id>:body`.
  - _Done as:_ migration 0044. `document_view` has its own id plus a unique (user, document), because sync actions
    address rows by id. Pages copy the root's container columns so filters stay cheap; access still reads the root.
- [x] **DOC3 Domain** (`@clyra/domain/src/document.ts`):
  - Zod schemas: create, update, move, share and publish. `MAX_DOCUMENT_DEPTH = 5`.
  - `SyncedDocument`, `SyncedDocumentMember`, `SyncedDocumentView` and `SyncedDocumentPin` types.
  - A pure `documentAccess(doc, viewer, ctx)` that returns `owner | edit | view | none`, so the browser and server
    decide access the same way. It's unit-tested across the matrix: container × workspace role × team membership ×
    direct role × link access.
  - Bump `SYNC_SCHEMA_VERSION`.
  - _Done as:_ `packages/domain/src/document.ts` also has `documentPlaceSchema` (container plus id),
    `documentDepthProblem` and slug helpers (`documentSlug` / `documentSlugId`, title plus the id's last 12 hex
    characters). `documentAccess` takes the container's visibility from the caller, so it stays pure. Sync schema 20.
- [x] **DOC4 Policy and sync groups** (`policy.ts`). Reading and editing resolve through the root (D24):
  - The owner can do everything.
  - A direct member gets their role.
  - Container access:
    - Workspace documents: all members can edit, guests can't.
    - Team documents follow the team's visibility. Public teams give edit by default.
    - Project and initiative documents follow that entity's visibility, including the private-team project rules (T8).
    - Issue documents follow the issue's team.
  - Link access: a workspace member who has opened the document by link gets `link_access`.
  - Sync groups for a document's rows:
    - Workspace documents sync to `ws:`.
    - Team, project, initiative and issue documents sync to the same groups as their container.
    - Personal documents sync to `user:` of the owner, each direct member, and each link viewer.
    - Membership and link changes emit group changes (G), so replicas gain or drop documents live.
  - _Done as:_ `packages/commands/src/documents-access.ts` (`requireDocument`, `documentAccessOf`,
    `documentGroups`, `visibleDocumentRootIds` for bootstrap). Workspace documents sync to `wsm:` (not `ws:`) because
    guests can't open them. The hub only regroups connections by team, so a personal grant (shared, or opened by link)
    is sent as inserts of the tree to `user:{them}` (`announceTree`), and a lost one as deletes (`withdrawTree`).
    Known gap: losing a team drops its team documents from the replica even for someone who is also a direct member,
    until the next full bootstrap.
- [x] **DOC5 Commands** (`packages/commands/src/documents.ts`), each with audit and sync actions:
  - Create and edit: `createDocument` (container, parent, optional template), `updateDocument` (title, icon),
    `duplicateDocument` (body copied, comments not), `addDocumentPage`.
  - Move: `moveDocument`, which covers set parent, remove from parent and change container. It rewrites the subtree's
    `root_id`, enforces depth ≤ 5, and refuses a cycle.
  - Delete: `deleteDocument` (soft, takes the subtree with it), `restoreDocument`, and `purgeDocument` (job only).
  - Personal: `recordDocumentView`, `pinDocument` / `unpinDocument`.
  - The `saveRichDoc` path derives `content_md` and `last_edited_*` for `document:*:body`.
  - _Done as:_ `packages/commands/src/documents.ts`. Moving or deleting a whole tree needs its owner; pages need edit.
    Taking a page out to the top level makes the mover its owner; moving a root under another tree drops its members
    and link access. A move sends D to the groups that lose the tree, then I to the new groups. `last_edited_*` is
    stamped at most once a minute per editor; the snapshot job writes `content_md` (`applyDocumentSnapshot`).
    Templates aren't in yet (no template model). Audit: `document.deleted`, `document.restored`.
- [x] **DOC6 Collab and API.**
  - Collab authorises `document:<id>:body` with `documentAccess`: view-only connections are read-only.
  - REST: `/api/v1/workspaces/:id/documents` (list, get, create, update, move, delete, restore). API keys respect it.
  - Wire `mutate.ts` and bootstrap. Add the replica's `STORED_MODELS`, `MODEL_TO_KEY` and store slices.
  - _Done as:_ rich doc names gain `document:<id>:body`; collab seeds a new body from `content_md`. Mutate ops:
    create/update/delete plus `move`, `restore`, `duplicate`, `view`, `pin`, `unpin` on `document`. REST also has
    `GET …/documents?deleted=1` for the recently deleted dialog. Bootstrap sends documents in partial bootstraps too
    (upserts).
- [x] **DOC7 Retention.** `maintenance.prune` purges documents deleted more than 30 days ago (D19), with their `rich_doc`,
      versions and comments.
  - _Done as:_ `purgeDeletedDocuments` (topmost deleted pages, 200 a run) calling `purgeDocument`. Favorites, pins,
    views, subscriptions and notifications cascade in the database, and their owners' replicas get D actions. Versions
    and comments don't exist yet: DOC17/DOC18 must cascade theirs from `document` (or extend the purge).

### B. Documents page and document page

- [x] **DOC8 Documents page** (`features/documents/`, route `/$workspace/documents`, sidebar item "Documents").
  - Header: the title, a `···` menu with "View recently deleted documents" (a dialog with Restore), and "+ New document".
    New documents are created in My documents.
  - Pill tabs: Recent, My documents, Shared with me, Workspace (D25).
  - Rows show icon, title, breadcrumb path, owner avatar and last edited time. Pinned documents come first. Parents can be
    expanded to show their pages.
  - **Filter menu** (`F`): Team, Creator, Owner, Visibility, Project, Initiative, Issue and Dates, applied locally over
    synced rows. "Advanced filter" comes with the M3 filter AST.
  - **Display options:** "Show viewed documents" and "Show non-matching parent documents". The second keeps a parent row
    when only a child matches.
  - Empty states per tab, as in the screenshot.
  - _Done as:_ `features/documents/` (model in `model/rows.ts`, tested). The sidebar item sits after My issues. The
    filter covers Team, Creator, Owner and Visibility; Project, Initiative, Issue and Dates wait for DOC13 (documents
    in work). Shared with me lists personal trees shared directly or opened by link ("Show viewed documents" adds the
    ones only viewed). `e2e/documents.spec.ts` written, not run.
- [x] **DOC9 Document page** (`/$workspace/document/$slugId`; the URL is a title slug plus a short id).
  - Header:
    - Breadcrumbs from the container through the parents, a favorite star, and the `···` menu.
    - On the right: Share, copy link, and the bell.
  - Body:
    - Icon picker, title, and a byline ("Created … by", then "Edited …").
    - "+ Add page" beside the title, and the list of sub-pages under it.
    - The editor, live through collab.
  - **`···` menu:**
    - Move to `⇧P` (a container and parent picker)
    - Add document page
    - Rename… `⇧R`
    - Duplicate
    - Share…
    - Copy › link, title, as Markdown
    - Pin to your Documents page
    - Favorite `Alt F`
    - Remind me `⇧H` (built: see "Reminders" under DOC9)
    - Show document history (DOC18)
    - Show author names `⇧A` (DOC19)
    - Download › (DOC22)
    - Delete
  - Editor additions:
    - `/page` creates a sub-page.
    - `/date` inserts a date.
    - A "Copy link" button on headings. Opening a `#heading` link scrolls to it.
  - View-only access shows a read-only editor and hides edit actions.
  - _Done as:_ `features/documents/pages/document-page.tsx`; the body reuses the live description editor
    (`LazyDocumentBody`). A slug whose document isn't synced is resolved by `GET …/documents/resolve/:slugId`, and
    opened by link when that's the way in. Not yet: Share (DOC11), the bell, the favorite star (DOC10), Move to inside
    another document (only My documents, Workspace and teams for now), `/page` and `/date`, heading links, history,
    author names and download (later tasks).
  - _Reminders:_ a personal `reminder` row per person per issue or document (`user:` group, ADR-0011),
    set, moved and cancelled through `create`/`update`/`delete:reminder`. The worker's `reminders.fire` job
    (every minute) turns a due reminder into a `reminder` inbox notification and deletes it; a reminder about
    something the person can no longer see, or with inbox reminders turned off, is deleted without one. The
    menu takes typed times ("4 pm", "2 days", "next fri 9am", parsed by `parseReminderTime` in the domain),
    quick choices and a Custom… dialog; the header shows a badge ("12 hours from now") with Reschedule and
    Cancel. Issues have the backend but no UI yet.
- [x] **DOC10 Favorites, pins and Recent.** The favorites sidebar shows documents. Opening a document records a view,
      debounced to once a minute per document. Pins are reorderable.
  - _Done as:_ a `document` favorite target (checked with `requireDocument`), the star on the document page (Alt+F),
    and pins reordered by dragging in the Pinned section (`updateDocumentPin`, sync op `update:document_pin`).

### C. Sharing and notifications

- [x] **DOC11 Share popover.**
  - "Add people…" searches members and guests. Rows show a role select (Can edit / Can view / Remove) and the owner shows
    "Owner".
  - General access: "Anyone in the workspace with the link", set to No access / Can view / Can edit.
  - A container switch: "Private documents", then a workspace, team or project, and back. A confirm dialog lists who
    gains or loses access.
  - Copy link. Guests can't change sharing on documents they don't own.
  - Commands: `shareDocument` (add, change or remove a member), `setDocumentLinkAccess`, and `moveDocument` for the
    container.
  - _Done as:_ `packages/commands/src/documents-sharing.ts` (editors share; guests only what they own; the owner can't
    be added; only active workspace members). New members and returning link openers get the tree sent; people who
    lose every way in get deletes. Sync ops `share` / `linkAccess`, REST `POST …/documents/:id/members` and
    `…/link-access`, audit `document.shared`, `document.unshared`, `document.link_access_changed`. The popover is
    `features/documents/components/share-popover.tsx`; the location switch (owner only) offers Private documents,
    the workspace and the viewer's teams (projects come later). New members start as Can edit, and the member row
    appears once the server confirms it.
- [x] **DOC12 Team link policy** (needs T2). Team settings → Access & permissions gets two settings: "Share documents by
      link" (on/off) and "Who can share workspace links" (owners / members). Turning it off makes link access to the
      team's documents stop working, and the page shows a warning.
  - _Done as:_ migration 0049 adds `team.doc_link_sharing` (default on) and `team.doc_link_sharers` (owners · members,
    default members), synced on the team row. The policy covers team and issue documents. `effectiveLinkAccess` reads
    as `none` while sharing is off and is used wherever link access grants anything (access checks, sync groups,
    bootstrap visibility, link resolution, recording a link view); the stored value is kept, so turning sharing back on
    restores each document's setting. `updateTeamDocumentSharing` (`PATCH …/teams/:id/document-sharing`, team owners
    and admins, audited as `team.updated`) withdraws or re-announces the affected trees for link viewers. It's a
    command of its own rather than part of `updateTeam`. `setDocumentLinkAccess` refuses to raise link access while
    sharing is off, and with "owners" only team owners and admins may change it. The Share popover and the document
    page explain both states. e2e written, not run.
- [x] **DOC13 Subscriptions and notifications.**
  - The bell popover lists subscribers with checkboxes, and you can subscribe a teammate. Creators are auto-subscribed.
  - New notification types, sent through `notify.fanout`, with inbox rendering and email categories:
    - `document_comment`, `document_comment_reply` and `document_mentioned`.
    - `document_shared` (you were added).
    - `document_changed` (a significant edit, meaning more than about 200 changed characters in a 30-minute window).
  - _Done as:_ migration 0045 (five notification types, `document.change_chars` / `change_notified_at`), subscriptions
    and notifications gain `document_id`. `createDocument` subscribes the creator; body mentions subscribe people who
    can open the doc. `applyDocumentSnapshot` adds up changed characters (common prefix/suffix diff) and emits
    `document.changed` at 200+ when no notice went out in the last 30 minutes; sharing emits `document.shared`.
    `notify-rules.ts` maps them to `document_mentioned`, `document_shared`, `document_changed`; categories: comment
    types → comments, mentioned → mentions, shared → assignments, changed → changes. The comment types fire once
    DOC17 adds document comments, and no email goes out until notifications branch 4. The bell is
    `features/documents/components/subscribers-menu.tsx`: the list is read over REST
    (`GET …/documents/:id/subscribers`), changes go through sync op `subscriber`. The inbox opens documents in its
    right pane.
- [x] **DOC14 References and search.**
  - `@` in any editor suggests documents. The mention node links to the document, and its preview respects access.
  - The search page gets its Documents tab and a `d ` prefix, indexing titles and `content_md`.
  - _Done as:_ a `documentMention` node in `@clyra/richtext` (inline atom with `id`, `label`, `href`; markdown is a
    plain link). The `@` picker in every editor lists people, then up to five documents from the replica (so only
    ones the writer can open). `DocumentMentionView` shows the current title and icon, and a locked "Private
    document" to anyone who can't open it; the stored label still sits in the derived markdown, so it can appear in
    exports and full-text matches of the containing issue. Server search returns `documents` (title and
    `content_md` by ILIKE within the actor's visible trees, title hits first, 30 at most); no trigram or tsvector
    index yet. The search page has a Documents tab, `d ` forces it, and body-only hits say "in the text".

### D. Documents attached to work

- [x] **DOC15 Entry points.**
  - Project and initiative Overview: a Documents section with `+`.
  - Team home: a Documents tab (T14).
  - Issue `···` menu: "Create document", and the issue page lists its documents.
  - Each new document is created in that container.
  - _Done as:_ `ContainerDocuments` (`features/issues/components/container-documents.tsx`, in the issues feature so
    projects, initiatives and team home use it without an import cycle): the container's top-level documents, latest
    edit first, and a `+` ("New document here") that creates one there and opens it. It sits under milestones on the
    project Overview, under sub-initiatives on the initiative page, as the team home Documents tab
    (`?tab=documents`), and on the issue page above Activity once the issue has documents; the issue `···` menu has
    "Create document". The server already placed and scoped these containers (DOC4); a DB test now covers issue and
    initiative documents.
- [x] **DOC16 Templates.**
  - `document_template` table: workspace or team, name, and the body as Tiptap JSON.
  - Settings → Documents → Templates, and Team settings → Templates: create, edit (the same editor, without collab),
    duplicate and delete.
  - A "Use template" picker when creating a document in a project, team or issue, and on an empty document's body.
  - _Done as:_ migration 0047 (`document_template`: workspace, optional team, name, icon, body jsonb). Commands in
    `document-templates.ts`: workspace templates for members (not guests), a team's for those who can see it and
    changed by those who can write its issues. Templates aren't synced; the pickers and settings read
    `GET …/document-templates`. `createDocument` takes `templateId`: the body becomes the new rich doc's first state
    (and `content_md`), and the template's icon is used when none is given. Settings → Documents → Templates and the
    team Templates tab share `DocumentTemplateList` (edit dialog with the rich editor, duplicate, delete). The
    Documents section's `+` becomes a Blank/template menu when templates exist, the issue `···` menu has "Create
    document from template", and an empty body offers the viewer's templates (applied in the editor, so collab
    carries it).

### E. Collaboration depth

- [x] **DOC17 Inline comments** (D26).
  - Generalise comments: add `comment.document_id` (issue_id becomes nullable, with a CHECK that exactly one is set) and
    `anchor_text`.
  - Select text, then use the bubble-menu comment button or `⌘⌥M`. The thread shows in a right rail beside its text.
  - Reply, resolve, "Show resolved comments", reactions, and mentions that notify.
  - Duplicating doesn't copy threads.
  - _Done as:_ migration 0046 (`comment.document_id`, `anchor_text`, nullable `issue_id` with the CHECK; reactions get
    `document_id`). The comment commands resolve a scope (issue or document) for access, sync groups and who a mention
    may notify; anyone who can open a document may comment. Document threads travel with their tree:
    `treeComments` adds them to `announceTree`, `withdrawTree`, moves and purges, and bootstrap sends them with the
    documents. The anchor is the `commentThread` mark in `@clyra/richtext` (markdown keeps only the text);
    `duplicateDocument` strips it. Notify rules give `document_comment`, `document_comment_reply` and
    `document_mentioned`. The rail is `features/documents/components/comment-rail.tsx`: cards beside their text from
    1280px up (stacked so they don't overlap), a list under the body below that, threads on deleted text and
    whole-document comments last, a Comments button in the header, "Show resolved", and the selection's thread
    highlighted. Starting a thread marks the text at once and a cancel removes it, so the anchor moves with edits
    while the comment is written. Viewers can comment on the whole document but can't anchor (that needs an edit).
- [x] **DOC18 Version history** (D27).
  - `rich_doc_version` table: name, id, state, created_at, author_ids[], and `kind` (auto · restore · import).
  - The collab service takes snapshots.
  - A history panel: a list grouped by day with authors, a read-only preview, and a diff highlight against the current
    version. "Restore this version" goes through a command.
  - _Done as:_ migration 0048. `rich_doc_version` also carries `document_id` (cascade) and `workspace_id`; the
    document row tracks `version_pending_since` and `version_authors`. Snapshots are taken in the command layer,
    not the collab service: every body save (`saveRichDoc`) notes its author, a save after 30 minutes of pending edits
    takes a version, and the `documents.versions` job (every minute) takes one once the body has been idle 5 minutes.
    A body identical to the latest version is not stored again. Retention runs in `maintenance.prune`: older than a
    year goes, except each document's latest 50. Restore is `POST …/versions/:vid/restore`: the command keeps the
    current body as a `restore` version (with the restorer as an author) and returns the old body, which the client
    applies through the live editor, so it syncs to collaborators and Undo reverts it. The diff is block level (LCS
    over blocks, comment anchors ignored): changed blocks are highlighted in the preview, with a count of blocks
    added since. Opened from the document's `···` menu, "Version history". e2e written, not run.
- [x] **DOC19 Author names.** Collab records `Y.PermanentUserData`, mapping Yjs client ids to users. "Show author names"
      (`⇧A`) colours text by author, with a legend. It's off by default and remembered per user.
  - _Done as:_ the collab server fills the `users` map (the `Y.PermanentUserData` layout) from Hocuspocus
    `onChange`: each new Yjs client id in an update is mapped to the authenticated user of the connection it came
    on, so browsers never claim an identity (`packages/collab/src/authors.ts`). Deletions aren't tracked (`ds`
    stays empty). The browser walks the Yjs fragment beside the ProseMirror document to get author ranges
    (`authorRanges` in `@clyra/richtext`) and draws them as decorations, recomputed shortly after changes. Text
    seeded from markdown or written before DOC19 has no author and stays uncoloured. The toggle is the
    `documentAuthors` preference (`···` menu and `⇧A`); the legend lists the authors shown, under the byline.
    Limitation: an editor could still write the `users` map directly from a modified client and misattribute
    text; it's advisory. e2e written, not run.

### F. Publishing and files

- [x] **DOC20 Document sharing settings** (Settings → Documents):
  - "Who can publish": editors / admins / nobody, for team, project and initiative documents.
  - A separate policy for workspace documents (default: admins).
  - A Public links table with document, published by, date and Revoke.
  - Audit: `document.published`, `document.unpublished`, `document.sharing_changed`.
  - _Done as:_ the two policies (`documentPublish`, default editors; `workspaceDocumentPublish`, default admins) live in
    `workspace.features`, so every member reads them from /me, but only `updateDocumentSharing`
    (`PATCH …/document-sharing`, admins) writes them, audited as `document.sharing_changed`. The publish and unpublish
    commands are here too (`POST`/`DELETE …/documents/:id/publish`), with the policy check (`canPublishUnder`) and
    the visibility rule (`visibleToEveryone`: workspace and initiative documents, team and issue documents in a team
    that isn't private, project documents with a team that isn't private; never personal ones). A public link is
    paused, not revoked, when its policy is Nobody or its tree stops being visible to everyone (`publicLinkPause`,
    for DOC21's route). Admins can revoke from the list even without access to the document. The Public links
    table shows Live or Paused with the reason. e2e written, not run.
- [x] **DOC21 Public pages.**
  - "Anyone with the link" → View, behind a confirm dialog. It's allowed only when every workspace member can see the
    document, so not for personal or private-team documents.
  - A public read-only route at the document's own URL, rendered from the Yjs body. It serves `noindex` and is
    rate-limited. The page shows title, body and public sub-pages, with no comments, no people and no workspace data.
  - Policy pauses make the link stop working, and it works again when the pause lifts. Revoking and publishing again
    reuses the URL.
  - _Done as:_ the server doesn't serve the SPA (Vite does in dev), so the public view is a route state, not
    server-rendered HTML. The `$workspace` guard lets visitors and other workspaces' members through on document
    URLs only (`outsider`), and the document route then renders `PublicDocumentView` with a Sign in bar; members
    who can't open a document fall back to the same view. Data comes from `GET /api/public/:workspace/documents/:slugId`
    (no session, 120 requests a minute per IP per server, `X-Robots-Tag: noindex`), which answers only for live public
    trees (`publicLinkPause`) and 404s otherwise. The body is built from the Yjs state with comment anchors removed,
    people mentions reduced to "@label", and mentions of documents linked only when those are public too ("Private
    document" otherwise). Breadcrumbs and sub-pages come from the same tree. The document route's head sets
    `robots: noindex`. Uploaded images and files in a public page need a session today, so they don't load for
    visitors. e2e written, not run.
- [x] **DOC22 Import and export** (D22).
  - Download › Markdown (sub-pages as a `.zip` of folders) and › PDF (a print stylesheet, then the browser's PDF).
  - Import from the Documents page `···` menu: `.md` or `.zip` files, imported into My documents. Folders become nested
    pages. Anything deeper than 5 levels moves up, and the final summary lists it. Images inside the zip are uploaded.
  - _Done as:_ zips are built and read in the browser with fflate, so the server only sees markdown. The layout logic
    (`features/documents/model/markdown-io.ts`, unit-tested) maps `Title.md` plus a `Title/` folder to a page and its
    sub-pages, both ways. Images in a zip go through `POST /api/v1/uploads` and their references are rewritten to the
    uploaded URLs. `POST …/documents/import` (`importDocuments`) creates the whole tree in My documents in one
    transaction, at most 500 pages. PDF is `window.print()` with an `@media print` stylesheet that keeps only the
    article marked `data-print-root`. A single page downloads as one `.md`.

### G. Quality

- [ ] **DOC23 e2e** (`e2e/documents.spec.ts`), plus a `ui-verifier` pass at desktop and mobile widths:
  - Personal: create a document, add a page, nest to 5 levels (the 6th is refused), move, delete, restore.
  - Sharing: share with a teammate, who sees it in Shared with me. Link access: a member opens it by link, a guest can't.
  - Containers: move into a team and the team sees it; move back to private and access is revoked live.
  - Collaboration: an inline comment notifies a subscriber; restore an old version.
  - Publish and open the document signed out; revoke and get a 404.
  - Markdown round trip: import a zip, then download it.
  - _Progress:_ the specs are written in `e2e/documents.spec.ts`, covering every flow above. Restoring an old version is
    covered by the DB test `document-versions.test.ts` instead: versions are taken by the worker after five quiet
    minutes, which an e2e run can't wait for. Still to do: run the specs, and the `ui-verifier` pass at desktop and
    mobile widths.

## 4.5 Suggested order

DOC1 → DOC2 → DOC3 → DOC4 → DOC5 → DOC6 → DOC8 → DOC9 → DOC10 → DOC7 → DOC11 → DOC13 → DOC14 → DOC15 → DOC17 → DOC16 →
DOC18 → DOC19 → DOC20 → DOC21 → DOC12 → DOC22 → DOC23

Branches:

1. `feat/documents-core` (A + B)
2. `feat/documents-sharing` (C)
3. `feat/documents-in-work` (D)
4. `feat/documents-collab` (E)
5. `feat/documents-publish` (F + DOC23)

## 4.6 Dependencies

| Task           | Needs                                                                 |
| -------------- | --------------------------------------------------------------------- |
| DOC4, DOC12    | Batch 3 T1 (team owners) and T2 (team access settings)                |
| DOC4           | T8, for private-team rules on projects and initiatives                |
| DOC15          | T14, the team home page                                               |
| DOC9 Remind me | Done: `reminder` table, `reminders.fire` job (see DOC9)               |
| DOC8           | The M3 filter AST, for "Advanced filter" only; plain filters ship now |
