# Clyra sync engine: target design

**Status:** Draft for approval · 2026-12-29. Extends [system design §5](01-system-design.md#5-the-sync-engine)
and [ADR-0002](../adr/0002-custom-sync-engine.md). The decisions marked **ADR** below need one before they're built.

## 0. Why this document

Clyra's sync engine was designed after Linear's (§5 of the system design), and its server side
mostly follows that design. The browser side doesn't yet. With 500+ issues the app lags, and every
reload downloads the whole workspace again. This document:

1. summarizes how Linear's sync engine works, from public reverse-engineering notes (§1)
2. compares Clyra's engine with it, file by file (§2)
3. sets the target design for Clyra (§3–§11)
4. orders the work into measurable steps (§12)

The goal is Linear's behaviour: the UI reads only from a local copy, so views, filters, sorting and
navigation never wait for the network. Edits apply instantly and survive reloads and going
offline. A returning visit loads from the browser's storage and fetches only what changed.

**Sources.** Linear doesn't publish its sync engine. Everything in §1 is secondhand:

- [wzhudev/reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)
  (SUMMARY.md, README.md and the DevTools screenshots in `imgs/`): one author's reading of Linear's
  minified client, and the source of most names in §1.1–§1.8 and §1.10. The author says it may be
  inaccurate and dated.
- [fujimon.com: Linear sync engine](https://www.fujimon.com/blog/linear-sync-engine): a summary of
  a 2024 talk by Tuomas Artman, Linear's co-founder. It confirms the object graph on MobX, the
  transaction queue persisted in IndexedDB, last writer wins for everything except issue
  descriptions (Yjs), and that conflicts are rare in practice.
- [performance.dev: How is Linear so fast](https://performance.dev/how-is-linear-so-fast-a-technical-breakdown)
  (May 2026): an outside author's breakdown from the shipped app, partly reconstructed. It is the
  source of §1.9.
- The architecture diagram from the same talk (shared by the project owner), in §1.10.

We copy the approach, not code.

## 1. How Linear's sync engine works

### 1.1 Models and the model registry

- Every synced entity (Issue, Team, Comment…) is a class registered in a **ModelRegistry**, with
  metadata for each property:
  - its **type**: `property`, `reference` (a foreign key such as `assigneeId`), `referenceModel`
    (the object it points to, resolved locally), `referenceCollection`, `backReference`,
    `referenceArray` (many-to-many), or `ephemeralProperty` (never stored)
  - whether it is **lazy**
  - whether it is **indexed**
- One-to-many sides (`User.assignedIssues`) are a **LazyReferenceCollection** keyed by a foreign
  key. It fills itself from local storage, or from the network when the data isn't there yet.
- The registry hashes all model and property metadata into a **schema hash**. A changed hash
  migrates or rebuilds the local database.

### 1.2 Load strategies

Each model declares how it reaches the client:

| Strategy              | Meaning                                                                                            | Example                |
| --------------------- | -------------------------------------------------------------------------------------------------- | ---------------------- |
| `instant`             | Sent in the bootstrap (the default)                                                                | Team, WorkflowState    |
| `lazy`                | Not in the bootstrap; all instances fetched at once on first need                                  | ExternalUser           |
| `partial`             | Fetched on demand, a subset at a time (e.g. "the comments of issue X"), tracked by a partial index | DocumentContent        |
| `explicitlyRequested` | Only when code asks for it                                                                         | DocumentContentHistory |
| `local`               | Stored only in the browser, never synced                                                           | (no model uses it yet) |

### 1.3 Object pool and observability

- Loaded models live in one in-memory **object pool** (id → model instance).
- Properties are **MobX observables**. A React component re-renders only when a property it read
  changes. Changing one issue's status re-renders the views that show that issue's status, and
  nothing else.
- Models are **hydrated lazily**: their data is read from storage when first used.

### 1.4 Local storage (IndexedDB)

- **`linear_databases`**: one entry per (user, workspace) with the database name, `schemaHash`
  and `schemaVersion`.
- **One database per workspace**, with one object store per model, and these extra stores:
  - **`_meta`**: per model, a `persisted` flag ("all instances of this model are here"). For the
    database: `lastSyncId`, `firstSyncId` (the cursor of the last full bootstrap),
    `subscribedSyncGroups` and `backendDatabaseVersion`.
  - **`_transaction`**: changes not yet confirmed by the server.
  - **partial index stores**: for each `partial` model, which subsets are already local (e.g.
    "comments of issue X: complete").

### 1.5 Bootstrap

- **`full`**: no local data, no cursor, or local data too old. The client streams
  `GET /sync/bootstrap?type=full&onlyModels=…`, with the models listed being `instant` plus
  already-needed `lazy` ones. It writes the rows to IndexedDB, then hydrates.
  - The stream ends with `lastSyncId`, the sync groups, the database version, and a model
    count the client checks.
  - Later builds split it into several cacheable requests.
- **`local`**: the usual case. The client loads from IndexedDB, then catches up through deltas
  from its stored `lastSyncId`. The network isn't needed to show the app.
- **`partial`**: loads a subset, e.g. a team's issues after the user joins the team.

### 1.6 Loading on demand

- **Partial indexes** are keys such as `issueId-<id>` (up to three references deep). If the index
  is missing, the client fetches the subset from the network and records the index.
- A **BatchModelLoader** groups the requests from one tick into one `/sync/batch` call (or a partial
  bootstrap filtered by sync groups).

### 1.7 Transactions (writes)

1. Setting a property updates the model in memory at once and records the old value.
2. `save()` creates an **UpdateTransaction**. Other types are Creation, Deletion, Archival,
   Unarchive and Local.
3. The transaction is queued and also written to the `_transaction` store, so it survives a reload
   or going offline.
4. A **TransactionQueue** batches the transactions created in the same tick (one microtask) into
   one request, capped in size.
5. The server answers with a `lastSyncId` per transaction. The transaction completes only when the
   client has received deltas up to that id, so the UI never shows the old value in between.
6. A refused transaction is rolled back. Transactions are reversible, which is also how **undo and
   redo** work.
7. Persisted transactions are replayed after a reload. Replay has to tolerate a change that already
   went through (for example, deleting a model that no longer exists).
8. Model rows in IndexedDB change only when the server confirms them.

### 1.8 Deltas

- Every committed change gets a **sync id** from one increasing counter. The server broadcasts
  **delta packets** of **sync actions** over a WebSocket to every client in the change's
  **sync groups**, including the one that made the change.
- A packet can hold more than the client sent, such as history entries the server adds.
- Action codes:

  | Code | Action                       |
  | ---- | ---------------------------- |
  | `I`  | insert                       |
  | `U`  | update                       |
  | `D`  | delete                       |
  | `A`  | archive                      |
  | `V`  | unarchive                    |
  | `C`  | covering                     |
  | `G`  | sync group change (also `S`) |

- Applying a packet runs under one exclusive lock, in this order:
  1. handle sync group changes, which may start a partial bootstrap
  2. load what the actions depend on
  3. write the new groups' data to IndexedDB
  4. apply every action to IndexedDB
  5. apply every action in memory, rebasing pending update transactions on top
  6. store the new `lastSyncId` (and `firstSyncId` if the groups changed)
  7. complete the transactions that were waiting for this sync id
- **Conflicts** are last writer wins, in server order. Pending local updates are rebased onto
  incoming changes.

### 1.9 Startup and rendering

From the performance.dev breakdown. It is unverified, but consistent with the sources above.

- **No workspace fetch on boot.** The app hydrates from IndexedDB into the MobX pool, and every UI
  query goes to the pool. The two heaviest tables, Issue and Comment, hydrate on demand, so "a
  10,000-issue workspace boots about as fast as a 100-issue one" (the author's inference).
- **One observable per property,** and every component that reads one is wrapped in `observer()`:
  "a 50-issue update is 50 cell re-renders, not a list re-render."
- **Write order:** update the observable, write the change to the durable transaction queue in
  IndexedDB, then queue it for the server. A refusal reverts the observable. Most invalid changes are
  refused before a transaction is even created, by the same rules running in the client.
- **Render first, authenticate second.** An inline script in `<head>` runs before any bundle. It
  reads the stored settings from `localStorage` and applies the theme, dark mode and sidebar width
  to `<html>` straight away. The session cookie is checked only by the WebSocket and the sync
  calls; a 401 there sends the user to sign in.
- **Critical CSS inline** for the app shell (borders, a logo pulse), so something correct paints at
  once.
- **Chunks:** about 21 MB of minified JavaScript in hundreds of route-level chunks, fetched on
  demand. `<link rel="modulepreload">` loads the boot chunks (MobX, the sync WebSocket, the
  database manager) in parallel, not in a waterfall.
- **Service worker:** a precache manifest of about 1,200 hashed assets, fetched after the first
  load, so the whole app is cached within seconds.
- **Fonts:** the variable font is preloaded with a CORS mode matching the CSS fetch (otherwise it
  downloads twice), with `font-display: swap`.
- **Motion:** only `transform` and `opacity` are animated, never layout properties. Appearing is
  near-instant and disappearing takes about 150 ms. List items have no transitions.
- **Keyboard first:** single keys edit the focused issue, two-key sequences navigate, and Cmd+K
  searches the local pool.

### 1.10 What the screenshots show

The talk diagram and the repository's screenshots of Linear's DevTools (`imgs/`) add these details.
They're observed values from one build, early 2025.

**The talk's architecture diagram** (Tuomas Artman): View (React components) ← Object graph (MobX
observables: Team → Issues → Assignee) ← **Object pool** (proxy objects). A change creates a
transaction in the **Transaction queue**, which is persisted to a **Tx store** (and bootstraps from
it after a reload), sent to the backend, and accepted or rolled back. The backend's sync updates
(insert, update, delete) go to a **Sync resolver**, which writes the **Object store** (IndexedDB)
and updates the object pool. The object store bootstraps the pool.

**`linear_databases`** has one row per workspace database: `name` (`linear_<hash>`),
`schemaHash`, `schemaVersion`, `userId`, `userVersion`, `version` (53 in that build) and
`createdAt`.

**Each workspace database** has 80 object stores, one per model, named by a hash of the model.
Partial models get a second store, `<hash>_partial`. The Issue store has an IndexedDB index on
every foreign key, among them `teamId`, `stateId`, `cycleId`, `projectId`,
`projectMilestoneId`, `parentId`, `labelIds`, `creatorId`, `assigneeId`, `subscriberIds`
and `number`.

**`_meta`** has one row per model, `{persisted: true|false}`. `Comment`, `Customer` and
`Webhook` are `false`: they aren't held in full. A final `meta` row holds `databaseId`,
`backendDatabaseVersion`, `bootstrappedAt`, `firstSyncId`, `lastSyncId`, `updatedAt` and
`userSyncGroups` (`{all: [...], optimized: [...]}`).

**Partial stores** list the subsets already loaded, one row per key:

- the Issue `_partial` store held one team id, meaning "all issues of this team are here". So in
  that build **issues themselves are loaded per team**, not all at once.
- the Comment `_partial` store held a team id and `issueId-<id>`: all comments of one team, and
  all comments of one issue.

**Partial index keys** are `<field>-<value>`, or the bare value for `teamId`. When an issue is
hydrated, the client works out every key that would already cover its comments: `issueId-<id>`,
the team id, `issue.cycleId-<id>`, `issue.creatorId-<id>`, `issue.assigneeId-<id>`,
`issue.subscriberIds-<id>` and `issue.stateId-<id>`. If any of them is stored, the comments are
local. Otherwise `hydrateModelsByIndexedKey` gets "needs_network_hydration" and hands the request to
the `batchModelLoader`. A model's dependencies are declared with `archiveType` and `deleteType`
(`CASCADE`) and `isOptional`. Issue alone has 117 of these transient keys.

**A stored transaction** (`_transactions`, auto-increment key) looks like
`{id: 1, type: "update", batchIndex: 0, modelClass: "Issue", modelId, changeSnapshot, additionalUpdateArgs, options}`.
`changeSnapshot.changes` holds per field `{original, updatedFrom, updated, unoptimizedUpdated}`,
built from the model's `modifiedProperties`.

**IndexedDB writes** for sync actions use `durability: "relaxed"`, which is faster and safe here,
since the server can always resend.

**One global `lastSyncId`:** the diagram shows a client's transaction response and the delta
packets carrying the same id (23466457). The next change in the same workspace can be several ids
later (23466463), because other workspaces' changes take the ids in between.

#### Browser storage (DevTools → Application, 2026-12-30)

| Where                                                                            | What it holds                                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| IndexedDB `linear_databases`, `linear_<hash>`                                    | The registry of local databases and one database per workspace (§1.4)                             |
| Cache storage `linear-sw-v16`                                                    | The service worker's app shell cache, versioned                                                   |
| localStorage `splashScreenConfig` (`sidebarWidth`, `navigationRail`…)            | Read by the boot script, so the first paint already has the right layout                          |
| localStorage `ApplicationStore` (`currentUserId`…), `userSettings`               | Who is signed in and UI settings (`myIssuesLastTab`…), so the app renders before it authenticates |
| sessionStorage `ephemeral_listItems_<route>`, `ephemeral_keyboardActive_<route>` | Per tab and per route: the list's focused item and keyboard mode, restored on back and forward    |
| sessionStorage `linear_tab_id`, `breadcrumbTrail…`, `linear_first_location_key`  | Which tab this is, and the navigation trail for back and breadcrumbs                              |

Only small UI state goes in localStorage and sessionStorage; workspace data is only in IndexedDB.

## 2. Clyra today compared with Linear

| Area                      | Linear                                                                                                   | Clyra today                                                                                                                                                                                                                  | Gap                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Server order, sync groups | One counter; team and user sync groups                                                                   | Gapless `sync_id` per workspace, `ws:` `team:` `user:` groups, NOTIFY fan-out ([hub.ts](../../packages/sync/src/hub/hub.ts))                                                                                                 | Matches. Per workspace by design (§3.1)              |
| Writes                    | Queued transactions, batched per microtask, wait for their sync id                                       | Ordered outbox, one request in flight, settles when the sync id comes back ([engine.ts](../../packages/sync-client/src/engine/engine.ts))                                                                                    | Matches, except persistence and batching             |
| Model registry            | Decorated classes, load strategy and indexes per model                                                   | A model list (`STORED_MODELS` in [replica.ts](../../packages/sync-client/src/replica/replica.ts)) plus a hand-written `MODEL_TO_KEY` map in the web app                                                                      | No metadata: no strategy, no indexes, no schema hash |
| In-memory store           | Object pool plus MobX: one change re-renders only its readers                                            | TanStack DB collections, **copied into one TanStack Store** ([sync.ts:80](../../apps/web/src/features/issues/data/sync.ts#L80)). Any change to one issue rebuilds the whole issue array, and all 118 store readers recompute | **Main lag source (to confirm by measuring, §12)**   |
| Lookups                   | Indexed references (`assigneeId`, `teamId`…)                                                             | `array.filter` over all rows in each hook ([hooks.ts](../../apps/web/src/features/issues/data/hooks.ts))                                                                                                                     | No indexes                                           |
| Local storage             | IndexedDB, one database per workspace, `_meta`, `_transaction`                                           | Memory only                                                                                                                                                                                                                  | **Every reload is a full bootstrap**                 |
| Bootstrap types           | `local` (the usual), `full`, `partial`                                                                   | `full` on every load; `partial` after joining a team                                                                                                                                                                         | No `local` bootstrap                                 |
| What loads up front       | Instant models only; comments and content load per object                                                | Open issues plus those closed in the last 30 days, **and every comment, reaction, label and relation of those issues** ([bootstrap.ts:324](../../packages/sync/src/bootstrap/bootstrap.ts#L324))                             | Comments should be partial                           |
| Loading on demand         | Partial indexes plus a batch loader                                                                      | `/sync/batch` exists for `issue_history`, `project_history` and `closed_issues`, but **nothing in the web app requests `closed_issues`**, so issues closed over 30 days ago never appear in lists                            | No partial indexes; a missing caller (a bug)         |
| Pending writes on reload  | Kept in `_transaction` and replayed                                                                      | Lost (the outbox is in memory)                                                                                                                                                                                               | Offline edits are lost on reload                     |
| Archive and restore       | Archival and Unarchive transactions                                                                      | REST calls ([archive.ts](../../apps/web/src/features/issues/data/archive.ts)); archived issues aren't in the replica                                                                                                         | Archiving isn't optimistic                           |
| App shell                 | Service worker serves the page from cache                                                                | None                                                                                                                                                                                                                         | Slower cold start; no offline start                  |
| Undo                      | Reversible transactions                                                                                  | Per-feature undo toasts                                                                                                                                                                                                      | No general undo                                      |
| Boot sequence             | Inline script applies theme and layout from `localStorage`; renders before authenticating; modulepreload | The shell waits for the session (`useMe`) and the bootstrap before the app shows                                                                                                                                             | Slower first paint                                   |
| Motion                    | Only `transform` and `opacity`; no list item transitions                                                 | Not audited                                                                                                                                                                                                                  | To check in SE1                                      |

## 3. Decisions kept from the current design

### 3.1 Sync ids per workspace, not one global counter

Linear's counter is global. Ours is gapless per workspace (§5.3 of the system design): it gives
each workspace a total order without a single global writer, and makes "missed a change" exact.
A client holds one cursor per workspace it has open. Nothing in Linear's approach depends on the
counter being global.

### 3.2 One write path

Every transaction still goes through `/sync/mutate`, into the same commands the REST API uses.
Archive and unarchive join the sync ops (§8), so the REST routes become thin wrappers like the
others.

### 3.3 Field-level last writer wins, Yjs only for rich text

No change.

### 3.4 Shared filter engine

Views, filters and sorting stay local queries over the local store, using the filter AST in
`@clyra/domain` (`view-filter`). The server runs the same AST for data the client doesn't hold
(§9). Filtering isn't moved to the server: a round trip per filter change is exactly what this design
avoids, and Linear doesn't do it either.

## 4. Model registry (`@clyra/domain`)

One declaration per synced model replaces `STORED_MODELS`, `MODEL_TO_KEY` and the per-model lists
in bootstrap:

```ts
export const MODELS = defineModels({
  issue: {
    load: "partial", // by team, with a window for closed issues: see §6
    partialBy: "teamId",
    group: "team", // which sync group its rows belong to
    indexes: ["teamId", "stateId", "assigneeId", "projectId", "cycleId", "parentId"],
    references: {
      teamId: "team",
      stateId: "workflow_state",
      assigneeId: "user",
      parentId: "issue",
    },
  },
  comment: {
    load: "partial",
    group: "team",
    partialBy: "issueId",
    indexes: ["issueId", "parentId"],
  },
  issue_history: { load: "explicitlyRequested", group: "team", partialBy: "issueId" },
  // …
});
```

- The server's bootstrap and batch loaders, the client store and its IndexedDB layout are all
  generated from this one list, so they can't drift apart.
- `SCHEMA_HASH` is computed from the declarations and replaces the hand-bumped
  `SYNC_SCHEMA_VERSION`. A new hash means a rebuilt local database (a full bootstrap) and, if the
  client's code is older than the server's, a reload.

## 5. In-memory store

**ADR: what replaces the mirror into TanStack Store.** Two options, both fine-grained:

| Option                                                      | For                                                                                                                                  | Against                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| **A. TanStack DB live queries directly** (recommended)      | Already our engine (ADR-0008 prefers TanStack). Live queries update incrementally and use indexes. Optimistic layer already in place | Each component's query has to be written as a live query; a bigger change to hooks |
| B. Own object pool with per-row and per-index subscriptions | Closest to Linear (MobX-like). Full control                                                                                          | We'd rebuild what TanStack DB already does, and the optimistic layer with it       |

Either way, these rules hold:

1. **No whole-array copies.** A change to one row touches that row and the indexes it is in.
2. **Indexes for the lookups views use:** by team, state, assignee, project, cycle, parent, and
   issue for comments. A hook reads one index entry, not all rows.
3. **Components subscribe to what they show.** A row subscribes to its issue; a list to its query
   result, which only changes when a matching row changes. Counts (sidebar badges, view counts)
   come from incremental queries too.
4. **Changes are batched per tick,** as today.

## 6. Load strategies for Clyra's models

| Strategy              | Models                                                                                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instant`             | workspace, user, team, team_member, team_resource, workflow_state, label, project and its milestones, dependencies, labels and updates, cycle, initiative and its links, view, favorites, subscriptions, notifications, documents (metadata), reminders, issue_label, issue_relation                                |
| `partial` by team     | issue, as Linear does (§1.10): **the teams you're a member of load at bootstrap**, other teams you can see (public teams you haven't joined) load when you open them. Within a team, open issues plus those closed in the last 30 days (`EAGER_CLOSED_ISSUE_DAYS`); issues your notifications are about always load |
| `partial`             | **comment** and **comment_reaction** (by issue or document), **issue_reaction** (by issue), **issues closed before the window** (by team, paged), document body                                                                                                                                                     |
| `explicitlyRequested` | issue_history, project_history, document versions                                                                                                                                                                                                                                                                   |
| `local`               | drafts not yet sent, UI state worth keeping (open panels, last view per team)                                                                                                                                                                                                                                       |

- The **comment count** for list rows stays available without loading comments: a `commentCount`
  on the issue row, kept current by the comment commands.
- A team's issues, once loaded, are recorded as the partial key `issue:team:<teamId>` and kept
  current by deltas, as Linear's Issue `_partial` store does.
- **Older closed issues** load page by page when a list needs them, for example the Done tab, a
  filter on completed or canceled issues, or scrolling to the end of a list grouped by status. The
  list shows "Load older" while more exist.

## 7. Local storage (IndexedDB)

One database per (user, workspace), named `clyra_<hash of userId+workspaceId>`:

| Store             | Contents                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| one per model     | confirmed rows only, keyed by id, with the model's indexes as IndexedDB indexes                                                                                                                   |
| `_meta`           | per model `{complete: boolean}` (Linear's `persisted`), and one `meta` row: `databaseId`, `schemaHash`, `serverVersion`, `bootstrappedAt`, `firstSyncId`, `lastSyncId`, `updatedAt`, `syncGroups` |
| `<model>_partial` | for each partial model, the keys already loaded, e.g. `team:<id>`, `issueId:<id>`, `closedBefore:<teamId>:<page>`                                                                                 |
| `_transactions`   | the outbox, auto-increment key: `{clientTxId, batchIndex, ops, createdAt}`, each op with the fields it changes and their previous values                                                          |

A registry database, `clyra_databases`, lists the workspace databases (`name`, `userId`,
`workspaceId`, `schemaHash`, `createdAt`), so signing out can delete them all and a schema change
can find stale ones.

- **Who writes:** only the leader tab writes (we already elect one with Web Locks). Others read, and
  receive changes over the BroadcastChannel as today.
- **When:** each applied delta packet is written in one IndexedDB transaction, before the cursor
  advances, so the stored rows and the stored `lastSyncId` always match. These writes use
  `durability: "relaxed"`, as Linear's do: if one is lost in a crash, the cursor is lost with it
  and the server resends. The outbox uses the default durability, since it can't be resent.
- **Covering keys:** a subset is local if any key that covers it is stored. Comments of an issue are
  local if `comment_partial` has `issueId:<id>` or the issue's `team:<id>`. The registry (§4)
  declares which keys cover which, so the check is generated, not hand-written.
- **Signing out** deletes the user's databases. Losing access to a team removes its rows, as the
  replica already does in memory.
- **Size:** a 10k-issue workspace without comments is about 10–20 MB, well within browser quotas.
  If the browser refuses storage, the engine runs in memory as today.

## 8. Writes

1. Optimistic apply, as today (TanStack DB transactions).
2. **Persist** the op to `_transactions` before sending it. After a reload, unsent ops are replayed
   by `clientTxId`. The server already runs each `clientTxId` exactly once, so a replay of a change
   that went through returns the original result. That avoids the replay hazard in §1.7.
3. **Batch** the ops of one tick into one `/sync/mutate` call, as today. Keep one request in flight
   so the order holds.
4. Settle when the cursor reaches the returned sync id, as today. On refusal, roll back and show why
   (the IS2 pattern for text).
5. **New ops** for `archive` and `unarchive` (and `restore` for deleted items), so they're
   optimistic and work offline like other changes. Archived issues leave the store with an `A`
   action and come back with `V`, which the protocol already reserves.
6. **Undo:** each op records its inverse (the previous field values, or delete for a create). Ctrl+Z
   sends the inverse as a new transaction. **ADR**, after the store change.

## 9. Bootstrap and catch-up

The client decides on startup:

| Situation                                                               | Bootstrap                                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A database with the current `schemaHash` and a `lastSyncId`             | **local**: show the app from IndexedDB at once, then catch up from `lastSyncId` |
| No database, a different hash, or the server says the cursor is too old | **full**, then write everything to IndexedDB                                    |
| New sync groups (joined a team)                                         | **partial** for those groups, as today                                          |

- **Catch-up:** the WebSocket already sends the actions missed since the cursor it was given. When
  the gap is large (say over 5,000 actions) or older than retention, the server answers
  `rebootstrap` (already in the protocol) and the client runs a full bootstrap in the background,
  keeping the stored data on screen until it finishes.
- **Full bootstrap:** keep the NDJSON stream, add `onlyModels`, and end with a row count per model
  that the client checks. Later, split it into one request per model group so a CDN or the browser can
  cache them (§13).
- **Partial loads:** `/sync/batch` takes a list of partial index keys
  (`?keys=comment:issueId:A,comment:issueId:B`). A loader collects the keys requested in one tick and
  sends them together. Each answer is written to IndexedDB and its keys recorded in `_partial`, so a
  later visit doesn't ask again. Deltas keep loaded subsets current, and subsets that aren't loaded
  are skipped.

## 10. Search and server-side lists

- **Local first:** quick search (the command palette, pickers, mentions) runs over the local store.
- **Server for what isn't local:** full-text search across all issues and comments (the existing
  `/search`), archived issues, the archive page, and issues closed before the window. Results
  merge into the same UI. Server lists use the shared filter AST and keyset pagination
  (`updatedAt, id`) instead of offsets.

## 11. App shell and startup

- A service worker caches the built SPA (HTML, JS, CSS, fonts), so a returning visit starts without
  the network. The boot chunks are precached first and the rest after the first load. Together with
  the local bootstrap, the app opens offline.
- **Render first, authenticate second.** On a returning visit the app shows the stored workspace at
  once. The session is checked by the first sync call (bootstrap catch-up or WebSocket), and a 401
  sends the user to sign in, which also clears that user's local databases if the session was
  revoked. Signing in still waits for the server.
- **An inline boot script** in `index.html` applies the stored theme, dark mode and sidebar width
  before any bundle runs, so the first paint is already correct (no flash).
- **`modulepreload`** for the boot chunks (router, sync engine, store, the issues list), so they
  load in parallel.
- **Fonts** preloaded with matching CORS mode and `font-display: swap`.
- It caches nothing from `/api` or `/sync`: data lives in IndexedDB, with its own rules.
- A new deploy is picked up in the background; the app offers a reload, or reloads on the next
  navigation, and the sync `reload` message still forces one when the schema changes.

## 11a. Rendering rules

These apply to every screen, alongside the store rules in §5:

- **Lists are virtualized,** as most already are (`virtual-grouped-list.tsx`, `virtual-cards.tsx`),
  and a row re-renders only when its own issue changes.
- **Animate only `transform` and `opacity`.** No transitions on list items. Appearing is
  near-instant and disappearing takes at most 150 ms.
- **Check in the client before creating a change,** with the shared `@clyra/domain` rules, so a
  refusal is rare and the optimistic value seldom has to revert (the IS14–IS22 mismatches in the
  stabilization plan are exactly this).

## 12. Measuring

No step is done without numbers. Before the first change:

- **Dev-only instrumentation:** the time and row count of each store update and each delta applied,
  render time per page (React Profiler), bootstrap size and time to interactive. It logs to the
  console when something takes over 16 ms (one frame).
- **Seed workspaces** of 1,000, 5,000 and 20,000 issues with comments (a script), for repeatable
  measurements.
- **A store benchmark** in Node (store update, index lookup, filter, sort at 500, 5k and 20k
  issues), kept in CI so a change can't make things slower unnoticed.

Targets, on the 5,000-issue workspace with 4× CPU throttling:

| Action                                         | Target                          |
| ---------------------------------------------- | ------------------------------- |
| Change one issue's status (input to paint)     | under 16 ms                     |
| Switch view tab or change a filter             | under 50 ms                     |
| Returning visit (local bootstrap) to usable    | under 500 ms                    |
| First visit (full bootstrap) to usable         | under 3 s (the ADR-0002 target) |
| Open an issue with 50 comments, not yet loaded | under 300 ms                    |

### 12.1 First results (CE1, 2026-12-29)

`pnpm --filter @clyra/sync-client bench` (`packages/sync-client/bench/store-options.ts`) runs in Node
without throttling and measures only the store's work, not React's. Medians in ms:

| Issues | Option           | Load | First list | Delta → list | Optimistic edit → list |
| ------ | ---------------- | ---- | ---------- | ------------ | ---------------------- |
| 500    | today (mirror)   | 10.7 | 0.01       | 0.39         | 0.39                   |
| 500    | A (live queries) | 2.1  | 4.4        | 0.06         | 0.08                   |
| 500    | B (map pool)     | 0.3  | 0.02       | 0.00         | 0.00                   |
| 5,000  | today (mirror)   | 24.3 | 0.08       | 2.8          | 3.1                    |
| 5,000  | A (live queries) | 11.2 | 9.0        | 0.04         | 0.06                   |
| 5,000  | B (map pool)     | 1.9  | 0.08       | 0.00         | 0.00                   |
| 20,000 | today (mirror)   | 87.6 | 0.43       | 14.4         | 14.5                   |
| 20,000 | A (live queries) | 54.1 | 31.4       | 0.06         | 0.07                   |
| 20,000 | B (map pool)     | 5.3  | 0.66       | 0.00         | 0.00                   |

"today" uses 40 list selectors. With all 118 of today's selectors, a change at 20,000 issues costs
31 ms. Throttled 4×, that is about 60 to 120 ms before React renders anything.

What this says:

1. **At 500 issues the store isn't the lag.** The mirror costs 0.4 ms per change; the time goes to
   rendering. Every change to an issue gives a new `issues` array, so the 12 hooks that select it and
   every visible row re-render: rows aren't memoised, and lists build a new `lookups` object each
   time. The dev panel (Ctrl+Alt+Shift+P, row `react.commit`) shows how long that takes in the
   browser.
2. **At 5,000 and 20,000 issues the mirror alone misses the 16 ms budget.**
3. **Option A is fast on changes and slow on a cold query.** Building one team's live query takes
   31 ms at 20,000 issues, over 100 ms throttled, so switching to a view whose query isn't live yet
   would miss the 50 ms target. It would need queries kept alive per team.
4. **Option B is fastest everywhere** in this simple form. The benchmark leaves out an optimistic
   layer and general queries, which TanStack DB gives us, so B's real cost is higher.

Next: a browser trace on a seeded workspace (`seed-demo.ts --issues 5000`), then the choice
between A and B (§14, question 1).

## 13. Plan

Each step ends with the full gate, its tests and before/after numbers.

| Step | What                                                                                                                | Why first                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| SE1  | Instrumentation, seed script and store benchmark (§12)                                                              | Confirms the cause before changing anything |
| SE2  | Fine-grained store: no whole-array copies, indexes, per-component subscriptions (§5). ADR for option A or B         | The likely lag; benefits every page         |
| SE3  | Model registry with load strategies and schema hash (§4)                                                            | Everything after it is generated from it    |
| SE4  | Comments and reactions become partial, loaded per issue through the batch loader; `commentCount` on issues (§6, §9) | Smaller bootstrap and memory                |
| SE5  | Older closed issues load page by page in lists (§6). Fixes the missing `closed_issues` caller                       | A visible bug today                         |
| SE6  | IndexedDB persistence and local bootstrap (§7, §9). ADR                                                             | Instant reloads                             |
| SE7  | Persisted outbox with replay (§8)                                                                                   | No lost offline edits                       |
| SE8  | Archive, unarchive and restore as sync ops (§8)                                                                     | Optimistic archiving; one write path        |
| SE9  | Service worker for the app shell (§11)                                                                              | Instant and offline start                   |
| SE10 | Server lists with keyset pagination; document search indexed (§10)                                                  | Scale for large workspaces                  |
| SE11 | Undo and redo from inverse ops (§8). ADR                                                                            | Linear parity                               |
| SE12 | Startup: inline boot script, render before authenticating, modulepreload, font preload (§11); motion audit (§11a)   | Faster first paint, no flash                |

SE1 and SE2 come before Stage 2 of the [issues stabilization plan](../plan/07-issues-stabilization.md);
the rest can run between its stages.

## 14. Open questions

1. **Option A or B for the store (§5).** We recommend A, if SE1's benchmark shows TanStack DB live
   queries stay under target at 20k issues; otherwise B.
2. **Size of the closed-issue window:** 30 days as today, or by count (the last N closed per team)?
3. **Encrypting IndexedDB at rest:** browsers don't, and Linear reportedly doesn't either. Is that
   acceptable for self-hosters with strict rules, or should storing data in the browser be a
   workspace setting?
4. **Issues per team (§6):** Linear's screenshots show issues loaded per team. We follow that:
   your teams load at bootstrap, other teams when opened. Should "your teams" also include teams you
   recently opened, or favourited? From IndexedDB we then read all stored issue rows at startup,
   which is fast for tens of thousands. Revisit if SE1's numbers show startup growing with issue
   count.
5. **Cacheable bootstrap (§9):** worth it only with a CDN in front. Defer until we have one.
