# Clyra core engines: system design

**Status:** Draft for approval · 2026-12-29. Builds on [03-sync-engine.md](03-sync-engine.md) (the target
behaviour, compared with Linear) and proposes [ADR-0015](../adr/0015-graphql-api.md) (GraphQL) and
[ADR-0016](../adr/0016-local-first-client.md) (local-first client). The work is in
[plan 08](../plan/08-core-engines.md).

03 says what the engine must do and how Linear does it. This document fixes the parts, the packages
they live in, their interfaces, the wire formats and the rules that hold between them. It copies
Linear's architecture and behaviour, not its code or schemas.

## 1. Goals and non-goals

**Goals**

- **Instant UI.** Every read and every edit answers from local memory. Opening a view, filtering,
  sorting and changing a field never wait for the network.
- **Offline read and write.** Edits made offline are kept across reloads and sent when the network
  returns.
- **Eventual consistency.** Every client converges on the server's order within a second of being
  online.
- **Scale by loading less.** Startup holds the working set (your teams, open issues). Comments,
  history, old closed issues and other teams load on demand.
- **A small developer model.** A screen reads with one hook and writes with one action. It never
  calls `fetch` for synced data and never writes to the store directly.
- **One write path.** Every write, from the app, the public API or a job, runs through
  `@clyra/commands`.

**Non-goals**

- CRDTs for every field. Fields use last-writer-wins plus the domain rules in commands. Yjs is used
  only for rich text (descriptions, documents), as today.
- Perfect ordering under long partitions. A client may diverge briefly. The server's order wins, and
  the client rebases its pending edits on top of it.
- Opening data that was never loaded while offline. It shows a "needs connection" state.
- Peer-to-peer sync between tabs or devices. Tabs share one connection through a leader tab.

## 2. Architecture

```mermaid
flowchart TB
  subgraph Browser
    direction TB
    UI["apps/web<br/>routes + feature UI"]
    subgraph React["@clyra/sync-react"]
      Hooks["useQuery · useModel · useEnsure · useSyncStatus"]
    end
    subgraph Actions["@clyra/client-models"]
      Act["model actions<br/>issue.update · label.merge …"]
    end
    subgraph Engine["@clyra/sync-client"]
      Store["Object pool<br/>collections + indexes"]
      Tx["Transaction queue"]
      Res["Sync resolver"]
      Load["Batch loader"]
      LDB["Local database<br/>IndexedDB"]
      Conn["Connection<br/>WS · leader tab"]
    end
    GqlC["@clyra/graphql-client"]
    Shell["@clyra/app-shell<br/>service worker · boot"]
    UI --> Hooks --> Store
    UI --> Act --> Tx
    Tx -->|optimistic layer| Store
    Tx <--> LDB
    Res --> LDB
    Res --> Store
    Load --> LDB
    Load --> Store
    Conn --> Res
    UI --> GqlC
  end
  subgraph Server["Server (one image, roles web/worker)"]
    Sync["@clyra/sync<br/>bootstrap · batch · mutate · hub"]
    Gql["@clyra/graphql"]
    Api["@clyra/api REST v1"]
    Cmd["@clyra/commands"]
    Jobs["@clyra/jobs"]
    PG[("Postgres<br/>sync_action log · LISTEN/NOTIFY")]
  end
  Tx -->|POST /sync/mutate| Sync
  Load -->|GET /sync/batch| Sync
  LDB -.->|first visit: GET /sync/bootstrap| Sync
  Conn <-->|/sync/ws deltas| Sync
  GqlC -->|POST /graphql| Gql
  Sync --> Cmd
  Gql --> Cmd
  Api --> Cmd
  Jobs --> Cmd
  Cmd --> PG
  Sync --> PG
```

The server side exists already and changes little: `@clyra/sync` gains registry-driven loaders and
partial keys, and `@clyra/graphql` is new. Most of the work is in the browser: the engine that is
half-built in `@clyra/sync-client` and spread over `apps/web/src/features/issues/data/` (about
3,900 lines today) moves into packages with one job each.

## 3. Packages

**Rule: every engine lives in a package. `apps/web` holds routes, screens and feature UI only.** It
reads through `@clyra/sync-react`, writes through `@clyra/client-models`, and asks for unsynced data
through `@clyra/graphql-client`. No file in `apps/web` touches IndexedDB, WebSocket, `/sync` or the
store's collections.

| Package                          | Runtime         | Owns                                                                                                   | Depends on                    | Status     |
| -------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------- |
| `@clyra/domain` `models/`        | both            | The model registry: fields, load strategy, sync group, indexes, references, covering keys, schema hash | nothing                       | new module |
| `@clyra/domain` `sync-protocol/` | both            | Wire types: actions, bootstrap lines, batch keys, mutate request/result, WS messages                   | nothing                       | extended   |
| `@clyra/sync-client`             | browser         | The engine: object pool, transaction queue, resolver, loader, local database, connection               | domain, `@tanstack/db`, `idb` | grows      |
| `@clyra/sync-react`              | browser         | React bindings: `SyncProvider`, `useQuery`, `useModel`, `useEnsure`, `useSyncStatus`, `useUndo`        | sync-client, react            | new        |
| `@clyra/client-models`           | browser         | Model actions: the ops and the optimistic change for every write the app makes                         | sync-client, domain           | new        |
| `@clyra/graphql-client`          | browser         | Typed documents (gql.tada), fetch transport, TanStack Query options                                    | domain, `gql.tada`            | new        |
| `@clyra/app-shell`               | browser + build | Service worker source, precache manifest (Vite plugin), inline boot script, update prompt hook         | vite (build only)             | new        |
| `@clyra/sync`                    | server          | Bootstrap streams, `/sync/batch`, `/sync/mutate`, WebSocket hub, presence                              | commands, db, domain          | grows      |
| `@clyra/graphql`                 | server          | GraphQL schema (Pothos), resolvers over commands and read helpers, Yoga handler at `/graphql`          | commands, db, domain, auth    | new        |
| `@clyra/commands`                | server          | Every write and every permission check                                                                 | db, domain                    | as today   |

Why these splits and not more:

- **The engine stays one package with modules.** The pool, queue, resolver, loader, local database and
  connection share one lock and one cursor. Splitting them into packages would make that contract
  public for no gain. Module folders with `index.ts` boundaries (CLAUDE.md package layout) keep them
  apart.
- **React bindings are separate,** so the engine has no React dependency and runs in tests, workers
  and a future desktop or mobile shell.
- **Model actions are separate from the engine,** because they are product rules (what a label merge
  changes locally), not sync mechanics. They are pure apart from `engine.transact`, so they're
  unit-tested without a browser.
- **The GraphQL client and app shell are separate** because they have their own dependencies and
  nothing in the engine needs them.

### 3.1 Module layout

```
packages/domain/src/models/
  define.ts          defineModel / defineModels, field kinds, load strategies
  registry.ts        every synced model, declared once
  keys.ts            partial keys and covering keys
  hash.ts            SCHEMA_HASH from the registry (replaces the hand-bumped SYNC_SCHEMA_VERSION)

packages/sync-client/src/
  registry/          runtime view of the domain registry: collections, indexes, store names
  pool/              the object pool: TanStack DB collections, indexes, optimistic layer
  transactions/      queue: create, persist, batch, send, settle, roll back, replay, undo stack
  resolver/          apply packets: groups, local database, pool, rebase, cursor, waiters
  loader/            covering-key check, per-tick batching, /sync/batch, partial-key bookkeeping
  local-db/          IndexedDB: registry db, workspace db, migrate by hash, read, write, clear
  connection/        WebSocket, leader election (Web Locks), BroadcastChannel relay, reconnect
  bootstrap/         full and partial bootstrap streams, NDJSON parsing (worker-ready)
  perf/              performance marks and counters for the dev overlay and benchmarks
  engine/            createSyncEngine: wires the modules; the public API
  index.ts

packages/sync-react/src/
  provider/          SyncProvider, engine context
  hooks/             useQuery, useModel, useEnsure, useSyncStatus, useUndo
  index.ts

packages/client-models/src/
  issue/ comment/ label/ project/ initiative/ cycle/ document/ view/ notification/ …
                     one module per model area: actions (ops + optimistic apply), selectors
  index.ts

packages/graphql/src/          server
  schema/            Pothos builder; one file per area (search, archive, history, audit, settings)
  context/           request → actor (session or API key), DataLoaders per request
  server/            graphql-yoga handler, limits, persisted queries
  index.ts

packages/graphql-client/src/   browser
  client/            fetch transport, error mapping, persisted-query ids
  documents/         gql.tada documents per screen
  queries/           TanStack Query options built from the documents
  index.ts

packages/app-shell/src/
  sw/                the service worker: precache, navigation fallback, update flow
  vite/              Vite plugin: build the worker, inject the precache manifest, inline the boot script
  boot/              the inline boot script (theme, sidebar width) and modulepreload list
  update/            useAppUpdate: "new version" prompt
  index.ts
```

### 3.2 Boundaries (dependency-cruiser)

- `apps/web` imports `sync-react`, `client-models`, `graphql-client` and `app-shell` through their
  `index.ts`, and `sync-client` only for types. It never imports `@tanstack/db`, `idb` or
  `sync-client` internals.
- `sync-client` imports no React, no `apps/*` and no server package.
- `client-models` reaches the engine only through `engine.transact` and the pool's read API.
- `graphql` imports `commands`, `db` (read helpers) and `domain`, never `sync`. Nothing in the
  browser imports it: the client uses the generated schema file only.
- `domain/models` stays pure: no `@tanstack/db`, no `drizzle`.

## 4. Core components

### 4.1 Model registry

One declaration per synced model, used by the server's bootstrap and batch loaders, the client pool,
the local database and the GraphQL schema.

```ts
export const issue = defineModel("issue", {
  load: { strategy: "partial", by: "teamId", eager: "memberTeams" },
  group: (row) => `team:${row.teamId}`,
  fields: { id: id(), teamId: ref("team"), stateId: ref("workflow_state"), title: text(), … },
  indexes: ["teamId", "stateId", "assigneeId", "projectId", "cycleId", "parentId"],
  covering: [["teamId"]],
});
```

| Strategy              | Meaning                                                     | Clyra models                                                        |
| --------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| `instant`             | Loaded at bootstrap, always complete                        | workspace, team, user, workflow_state, label, project, cycle, view… |
| `partial`             | Loaded by a key (team, issue); the loaded keys are recorded | issue (by team), comment and reactions (by issue)                   |
| `lazy`                | Loaded in full the first time something reads it            | initiative updates, project updates                                 |
| `explicitlyRequested` | Loaded only by a screen that asks, never kept complete      | issue_history, project_history, old closed issues                   |
| `local`               | Exists only in the browser, never sent                      | drafts, collapsed groups, last-opened view                          |

`SCHEMA_HASH` is computed from the declarations. A different hash rebuilds the local database (4.4).

### 4.2 Object pool

- Confirmed rows plus an optimistic layer, in TanStack DB collections with the registry's indexes
  (ADR-0016 option A). If the CE1 benchmark rules that out, the pool becomes a plain
  `Map<id, Row>` per model with per-row and per-index subscriptions (option B). The public API below
  is the same for both.
- Reads are synchronous. A live query re-runs only when rows it matched, or rows entering its
  filter, change. React reads through `useSyncExternalStore`, so a component re-renders only when its
  own result changes.
- References resolve through the pool (`issue.stateId` → workflow_state), never through copies
  stored on the row.

### 4.3 Transaction queue

A user edit becomes a transaction. The pool changes at once; the local database's model stores do
not.

```ts
type ClientTransaction = {
  clientTxId: string; // UUIDv7, also the server's exactly-once key
  batchIndex: number; // transactions created in one tick share a batch
  ops: MutateOp[]; // as sent to /sync/mutate
  undo: MutateOp[]; // inverse ops, from the previous values
  previous: Record<string, Record<string, unknown>>; // modelId → fields before the edit
  createdAt: number;
  state: "created" | "queued" | "sending" | "awaitingSync" | "done" | "failed";
  syncId?: number; // from the server's answer
};
```

- **Persisted before sent:** a transaction is in `_transactions` before it leaves the tab.
- **Batched per tick:** everything created in one tick goes in one `POST /sync/mutate`, one request
  in flight at a time, in order.
- **Settled by sync id:** the server answers with a sync id per transaction. The transaction stays in
  the optimistic layer until the resolver has applied deltas up to that id, so the UI never
  flickers back to the old value.
- **Rolled back on refusal:** the optimistic change is removed, the promise rejects with the
  server's code and message, and the UI shows it.
- **Replayed after reload:** stored transactions are re-applied to the pool at startup and sent again
  with the same `clientTxId`. The server's `client_transaction` table makes the second send a no-op.

Writes go over HTTP, not the WebSocket. Linear sends them as HTTP GraphQL mutations too: HTTP gives a
clear answer per request, passes through proxies that drop sockets, and carries the session cookie.
The WebSocket carries only server → client packets.

### 4.4 Local database (IndexedDB)

```
clyra_databases                          one per browser profile
  databases   { name, userId, workspaceId, schemaHash, createdAt }

clyra_<hash(userId, workspaceId)>        one per (user, workspace)
  <model>                                one store per model, keyPath "id", registry indexes
  <model>_partial                        loaded partial keys, e.g. "teamId:<id>", "issueId:<id>"
  _meta     { schemaHash, serverDbVersion, lastSyncId, firstSyncId, groups, bootstrappedAt }
  _transactions  ClientTransaction rows, keyed by autoincrement
```

- **Only confirmed data goes into model stores:** bootstrap rows, batch-load rows and deltas. An
  optimistic edit lives only in the pool and `_transactions`. A crash mid-edit therefore never leaves
  an unconfirmed value that looks confirmed.
- **The cursor moves with the rows.** A packet's rows and `_meta.lastSyncId` are written in one
  IndexedDB transaction, so a reload resumes from exactly what is stored.
- **Relaxed durability** for packet writes: a lost write is re-sent by the server from the cursor.
  `_transactions` writes use the default durability, because a lost transaction is a lost edit.
- **Only the leader tab writes.** Other tabs read the database at startup and then follow the
  leader's relayed packets.
- **Rebuilt, not migrated:** a new schema hash or server database version deletes the workspace
  database and runs a full bootstrap. Pending transactions are kept and replayed.
- **Cleared on sign-out** and when the server refuses the session. If the browser refuses storage
  (private mode, quota), the engine runs in memory, as it does today.

### 4.5 Sync resolver

Applies server packets in sync-id order under one exclusive lock:

1. **Group changes** (`G`, or a `groups` message). A new team group starts a partial bootstrap for
   it; a lost group deletes its rows from the pool and the local database.
2. **Local database:** rows and cursor, in one IndexedDB transaction.
3. **Pool:** confirmed rows replace the confirmed layer. Pending optimistic updates on the same
   fields are rebased on top: the user's pending value still shows until its transaction settles or
   fails.
4. **Cursor and waiters:** transactions waiting for a sync id at or below the new cursor settle.
5. **Relay** to follower tabs over the BroadcastChannel.

A gap in sync ids (a missed packet) triggers a catch-up from the cursor. `rebootstrap` from the server
(the cursor is too old) runs a full bootstrap and keeps pending transactions.

### 4.6 Batch loader

- `ensure(key)` checks the pool's `<model>_partial` record and the covering keys first. For example,
  comments of an issue are covered when the issue's team was loaded with comments.
- Keys asked for in the same tick go in one `GET /sync/batch?keys=…`. Rows are written to the local
  database and the pool, then the key is recorded.
- Loaded subsets stay current through deltas. A delta for a subset that isn't loaded is skipped,
  unless it brings the row into a loaded subset (an issue moved into a loaded team).
- `explicitlyRequested` pages (history, old closed issues) are fetched per page and kept in the pool
  only while a screen holds them.

### 4.7 Connection

- One WebSocket per workspace, opened by the leader tab, chosen with the Web Locks API. When the
  leader closes, another tab takes the lock and reconnects from the shared cursor.
- Reconnect with backoff and jitter. `navigator.onLine` and `visibilitychange` speed it up.
- `SESSION_REVOKED_CLOSE` (4401) clears the local database and sends the user to sign in. A `reload`
  message with a new schema means a new app version: the app-shell update flow takes over.
- Presence goes over the same socket.

### 4.8 React bindings (`@clyra/sync-react`)

```ts
const issues = useQuery((c) => c.issue.where({ teamId, stateType: ["started", "unstarted"] }));
const issue = useModel("issue", id); // undefined, then the row; loads if partial
const { loaded } = useEnsure({ model: "comment", by: "issueId", value: id });
const status = useSyncStatus(); // online · syncing · offline · pending edits
const { undo, redo, canUndo } = useUndo();
```

Screens call these and nothing else for synced data. The current hooks in
`features/issues/data/hooks.ts` become one-line wrappers, then disappear.

### 4.9 Model actions (`@clyra/client-models`)

Linear's developer model is `issue.title = "x"; issue.save()`. Ours is an action per write, with the
same effect: the change shows at once, a transaction is queued, and the server decides.

```ts
export const issueActions = (engine: SyncEngine) => ({
  update: (id: string, patch: IssuePatch) =>
    engine.transact(
      [{ op: "update", model: "issue", id, data: patch }],
      (d) => d.issue.update(id, applyIssueRules(patch)), // e.g. setting an SLA clears the due date
    ),
});
```

- Each action validates with the same `@clyra/domain` schema as the command, so a bad edit is
  refused before it shows.
- The optimistic change applies only rules the browser can know (the domain rules). Everything else
  is the server's answer.
- Today's `features/issues/data/*-mutations.ts` move here, model area by model area.

### 4.10 GraphQL (ADR-0015)

`@clyra/graphql` serves reads the pool doesn't hold (search, the archive page, history pages, audit
log, admin settings) and the public API with personal API keys. Resolvers call commands for writes
and use the same visibility rules as bootstrap for reads. `@clyra/graphql-client` gives screens typed
TanStack Query options. Results are not written into the pool. See §6 for the split.

### 4.11 App shell (`@clyra/app-shell`)

- The service worker precaches the shell: `index.html`, entry and route chunks, CSS, fonts and icons.
  It never caches `/api`, `/graphql`, `/sync` or uploads.
- Navigations are served from the cache first. A new build's worker installs in the background and
  activates on the next reload. `useAppUpdate` offers "Reload to update" when it is waiting.
- The inline boot script sets the theme, dark mode and sidebar width from `localStorage` before the
  first paint, so there is no flash.

## 5. Flows

### 5.1 Returning visit (local bootstrap)

1. The service worker serves `index.html` and the entry chunks from its cache.
2. The boot script applies the theme and layout.
3. The engine opens `clyra_databases`, finds the workspace database with the current schema hash, and
   reads the `instant` stores and the loaded partial subsets into the pool. The app renders: no
   network has been used.
4. Stored transactions are re-applied to the pool's optimistic layer.
5. The leader opens the WebSocket with `cursor = lastSyncId`. The hub sends what was missed and the
   resolver applies it. A 401 sends the user to sign in.
6. The queue sends the stored transactions.

### 5.2 First visit, or a new schema hash (full bootstrap)

1. `GET /sync/bootstrap?type=full&teams=<your teams>` streams NDJSON from one database snapshot,
   ending with `{lastSyncId, groups, schemaHash}`.
2. Rows go into the local database in chunks and into the pool. The parser runs in a worker only if
   CE1 shows it needs one.
3. The cursor is set and the WebSocket opens as in 5.1.

### 5.3 An edit

1. The screen calls an action, e.g. `issue.update(id, { stateId })`.
2. `engine.transact` validates, applies the optimistic change to the pool and writes the transaction
   to `_transactions`.
3. At the end of the tick the queue sends the batch to `/sync/mutate`.
4. The server runs each transaction through commands in its own database transaction, appends sync
   actions, and answers `{clientTxId, ok, syncId}`. `pg_notify` wakes the hub, which sends the delta
   to every connection in the groups, the sender included.
5. The resolver applies the delta. The transaction settles and leaves `_transactions`.
6. On a refusal the optimistic change is rolled back and the screen shows the message.

### 5.4 A change from someone else

The hub sends the packet. The leader's resolver applies it (4.5) and relays it to the other tabs.
Components whose query results changed re-render; nothing else does.

### 5.5 Loading on demand

A component calls `useEnsure` or `useModel` for something partial. The loader checks covering keys,
batches the keys of one tick into `/sync/batch`, stores the rows and records the key (4.6). Offline,
the hook reports `needsNetwork` and the screen says so.

### 5.6 A screen the pool doesn't serve

Search, the archive page, audit log and admin settings use `@clyra/graphql-client` query options
through TanStack Query, with its caching and refetching.

## 6. Protocols

| Path                        | Protocol                                              | Why                                                                         |
| --------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------- |
| Bootstrap                   | `GET /sync/bootstrap` NDJSON stream                   | Rows, streamed from one snapshot; no envelope cost                          |
| On-demand loads             | `GET /sync/batch?keys=…` NDJSON                       | Many partial keys in one request                                            |
| Deltas, presence            | `/sync/ws` WebSocket, server → client                 | Push, ordered by sync id                                                    |
| App writes                  | `POST /sync/mutate` (HTTP)                            | Exactly-once by `clientTxId`, a clear answer per transaction, settled by id |
| Reads the pool doesn't hold | `POST /graphql`                                       | One typed schema; fields per screen; DataLoader batching                    |
| Public API                  | `POST /graphql` with personal API keys                | What Linear offers; one schema for the app and integrations                 |
| REST v1                     | Kept for auth, uploads, webhooks and existing clients | No breaking change; no new endpoints                                        |

Wire types additions in `@clyra/domain/sync-protocol`:

```ts
type PartialKey = { model: SyncModel; by: string; value: string };
type BatchRequest = { workspaceId: string; keys: PartialKey[]; cursor: number };
type BatchLine =
  { m: SyncModel; d: Record<string, unknown> } | { done: PartialKey[]; lastSyncId: number };
type BootstrapMeta = {
  lastSyncId: number;
  groups: string[];
  schemaHash: string;
  serverDbVersion: string;
  teams?: string[];
};
```

`MutateRequest`, `MutateResult` and `ServerMessage` keep their current shapes. `reload` carries the
schema hash instead of a version number.

## 7. Rules that always hold

1. **The pool is the UI's only source for synced data.** The network is a background sync target.
2. **Writes are transactions, not row writes.** The pool's optimistic layer and `_transactions`
   change on an edit; model stores change only from confirmed data.
3. **The server orders.** Per-workspace, gapless sync ids from `workspace.last_sync_id`. Clients are
   optimistic and converge on the server's order.
4. **One write path.** `/sync/mutate`, GraphQL mutations, REST and jobs all call commands.
5. **Load the working set, then on demand.** `instant` only for small, always-needed models.
6. **The shell is cached by the service worker; data by IndexedDB.** Never the other way round.
7. **A client never sees more than its groups.** Bootstrap, batch, deltas and GraphQL use the same
   visibility rules.

## 8. Failure cases

| Case                                   | Behaviour                                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The server refuses a transaction       | Roll back its optimistic change; show the message; later transactions on the same row are rebased   |
| Two users edit the same field          | Last write in server order wins; the other client's view updates when the delta arrives             |
| The tab crashes mid-edit               | The transaction is in `_transactions` and is sent after reload                                      |
| A packet is lost or the socket drops   | Reconnect and catch up from the stored cursor                                                       |
| The cursor is older than the log keeps | `rebootstrap`: full bootstrap, pending transactions kept                                            |
| Access to a team is removed            | Group change: its rows leave the pool and the local database                                        |
| A new app version                      | `reload` message or waiting service worker: prompt to reload; a new schema hash rebuilds local data |
| Storage refused or full                | Run in memory; warn once                                                                            |
| The session is revoked                 | Socket closes with 4401; local data is cleared; sign in                                             |
| Several tabs                           | One leader holds the socket and writes IndexedDB; followers get relayed packets                     |

## 9. Offline behaviour (acceptance tests)

| Action                               | Offline                                            | Back online                       |
| ------------------------------------ | -------------------------------------------------- | --------------------------------- |
| Filter, sort, group, switch views    | Instant, from the pool                             | Same                              |
| Edit a field, create an issue        | Instant; queued; survives a reload                 | Sent in order; the delta confirms |
| Comment on an issue                  | Instant; queued                                    | Sent                              |
| Open an issue whose comments loaded  | Instant                                            | Same                              |
| Open something never loaded          | "Needs a connection" state                         | Loads                             |
| Search, archive page, settings pages | "Needs a connection" state                         | Loads through GraphQL             |
| Reload the app                       | Shell from the service worker, data from IndexedDB | Catches up from the cursor        |

These rows become Playwright specs (with `context.setOffline`) as the steps that enable them land.

## 10. Performance budget and measuring

Targets, on a seeded workspace of 20,000 issues with 4× CPU throttling (03 §12):

| Measure                             | Target                |
| ----------------------------------- | --------------------- |
| Edit to paint                       | < 16 ms               |
| Switch a view                       | < 50 ms               |
| Returning visit to first list paint | < 500 ms              |
| First visit to first list paint     | < 3 s                 |
| Long tasks while scrolling a list   | none > 50 ms          |
| Offline → online convergence        | < 1 s after reconnect |

After each plan step we record these numbers, plus a Performance trace of switching views and
changing a status, and compare them with the same trace in Linear. Bootstrap parsing and startup
IndexedDB reads move to a Web Worker only if those numbers show long tasks there. The pool stays on
the main thread: React reads it synchronously, and a worker boundary on every read would cost more
than it saves.

## 11. Getting there from today

No big switch. Each plan 08 step leaves the app working:

1. Measure today (CE1).
2. Create `sync-react` and `client-models` with the current engine underneath, then move screens
   onto them area by area. The `issuesStore` mirror goes when the last screen has moved (CE2).
3. Generate the server loaders and client collections from the registry (CE3).
4. Partial loading (CE4, CE5), then the local database and persisted transactions (CE6, CE7).
5. GraphQL alongside REST (CE9–CE14), then the app shell and startup (CE15, CE16).
