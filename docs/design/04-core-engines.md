# Clyra core engines: architecture

**Status:** Draft for approval · 2026-12-29. Builds on [03-sync-engine.md](03-sync-engine.md) (the target
behaviour, compared with Linear) and proposes [ADR-0015](../adr/0015-graphql-api.md) (GraphQL) and
[ADR-0016](../adr/0016-local-first-client.md) (store, local storage, service worker). The work is in
[plan 08](../plan/08-core-engines.md).

This document fixes the parts, their boundaries and how data moves between them. 03 says what the engine
must do; this says how the code is laid out to do it.

## 1. The parts

```mermaid
flowchart LR
  subgraph Browser
    UI[React views] --> Store
    subgraph Engine["@clyra/sync-client"]
      Store[Object store<br/>TanStack DB collections + indexes]
      Tx[Transaction queue]
      Loader[Batch loader]
      Resolver[Sync resolver]
      Persist[Persistence<br/>IndexedDB]
      Conn[Connection<br/>WebSocket, leader tab]
    end
    UI -->|edit| Tx
    Tx -->|optimistic| Store
    Tx <--> Persist
    Loader --> Store
    Loader <--> Persist
    Resolver --> Store
    Resolver --> Persist
    Conn --> Resolver
    GQL[GraphQL client] 
    UI --> GQL
    SW[Service worker<br/>app shell cache]
  end
  subgraph Server
    Sync["@clyra/sync<br/>bootstrap · batch · mutate · hub"]
    Gql["@clyra/graphql<br/>Yoga + Pothos"]
    Rest["@clyra/api<br/>REST v1"]
    Cmd["@clyra/commands"]
    PG[(Postgres)]
  end
  Tx -->|POST /sync/mutate| Sync
  Loader -->|GET /sync/batch| Sync
  Conn <-->|/sync/ws deltas| Sync
  Persist -.->|first visit: GET /sync/bootstrap| Sync
  GQL -->|POST /graphql| Gql
  Sync --> Cmd
  Gql --> Cmd
  Rest --> Cmd
  Cmd --> PG
```

| Part                  | Owns                                                                                                                             | Never                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **Model registry**    | One declaration per synced model: load strategy, sync group, indexes, references, covering keys, schema hash. In `@clyra/domain` | Runtime state                              |
| **Object store**      | Confirmed rows plus the optimistic layer, in TanStack DB collections with indexes; live queries for the UI                       | Network, IndexedDB                         |
| **Transaction queue** | Optimistic changes, their persistence, batching, sending, settling, rollback, replay                                             | Writing confirmed rows                     |
| **Sync resolver**     | Applying delta packets in order to IndexedDB, then to the store; group changes; rebasing                                         | Deciding what to load                      |
| **Batch loader**      | Partial and lazy loads: covering-key checks, batching keys per tick, `/sync/batch`                                               | Writes                                     |
| **Persistence**       | The IndexedDB databases, their schema, reads at startup, relaxed writes for deltas                                               | Business rules                             |
| **Connection**        | The WebSocket, the leader tab (Web Locks) and the BroadcastChannel to followers, reconnect                                       | Parsing models                             |
| **GraphQL client**    | Request-response data the store doesn't hold: search, archive, history pages, settings, admin screens                            | Data the store already holds               |
| **Service worker**    | The app shell: HTML, JS chunks, CSS, fonts                                                                                       | Any `/api`, `/graphql` or `/sync` response |
| **`@clyra/sync`**     | Bootstrap streams, batch loads, the mutate endpoint, the WebSocket hub and fan-out                                               | Business rules (they're in commands)       |
| **`@clyra/graphql`**  | The GraphQL schema and resolvers, generated over commands and read helpers                                                       | Writing to the database directly           |
| **`@clyra/commands`** | Every write and every permission check, as today                                                                                 |                                            |

**The rule that decides where a read goes:** if the model is in the registry, the UI reads it from the
store, and the engine loads it there (bootstrap, partial load or lazy load). Only data that isn't synced
goes through GraphQL: search hits, the archive page, audit log pages, admin settings. A screen never
asks the server for issues it could get from the store.

## 2. Package layout

```
packages/domain/src/
  models/            the model registry: defineModels, the declarations, SCHEMA_HASH, covering keys
  sync-protocol/     wire types (unchanged, extended for partial keys)
  view-filter/       the filter AST and evaluator (unchanged)

packages/sync-client/src/
  registry/          runtime view of the domain registry: collections, indexes, IndexedDB stores
  store/             TanStack DB collections, indexes, live-query helpers, optimistic layer
  persistence/       IndexedDB: open, migrate, read all at startup, write a packet, clear
  transactions/      the queue: create, persist, batch, send, settle, roll back, replay, undo
  resolver/          applyDelta: groups, IndexedDB, store, rebase, cursor, waiters
  loader/            covering-key check, per-tick batching, /sync/batch, partial keys
  connection/        WebSocket, leader election, relay, reconnect, presence
  engine/            createSyncEngine: wires the above; the public API
  index.ts

packages/graphql/src/          (new, server only)
  schema/            Pothos builder, one file per area (issues, search, archive, history, settings)
  context/           request → CommandContext (session or API key), DataLoaders per request
  server/            graphql-yoga handler mounted in Hono at /graphql
  index.ts

apps/web/src/
  shared/lib/graphql.ts        typed client (gql.tada documents, fetch transport)
  sw.ts                        the service worker source
  boot.ts / index.html         inline boot script, modulepreload list
```

dependency-cruiser rules to add:

- `sync-client` modules talk through their `index.ts`. Only `engine/` wires them together.
- `apps/web` never imports `sync-client` internals, only its `index.ts`.
- `packages/graphql` may import `commands`, `db` (read helpers only) and `domain`, never `sync`.
- Nothing in the browser imports `packages/graphql`. The web app uses the schema through generated
  types only.

## 3. Interfaces

The engine's public API stays small. Hooks in the web app are built on it.

```ts
// @clyra/sync-client
export function createSyncEngine(opts: SyncEngineOptions): SyncEngine;

export type SyncEngine = {
  /** Live query over the store; re-runs only when rows it matched change. */
  query<T>(q: (c: Collections) => LiveQuery<T>): Subscribable<T[]>;
  /** One row, by id; undefined until loaded. Triggers a load when the model is lazy or partial. */
  get<M extends ModelName>(model: M, id: string): Subscribable<Row<M> | undefined>;
  /** Make sure a subset is local (a team's issues, an issue's comments); resolves when it is. */
  ensure(key: PartialKey): Promise<void>;
  /** An optimistic transaction: apply runs at once; the ops go to the server. */
  transact(ops: MutateOp[], apply: (draft: Drafts) => void): Promise<void>;
  undo(): void;
  redo(): void;
  status: Subscribable<SyncStatus>;
  dispose(): void;
};
```

- `Subscribable` fits `useSyncExternalStore`, so a component re-renders only when its own result
  changes.
- `PartialKey` is generated from the registry: `{ model: "issue", by: "teamId", value }`,
  `{ model: "comment", by: "issueId", value }`, `{ model: "issue", closedBefore, teamId, page }`.
- The web app's hooks (`useIssues`, `useIssue`, `useComments`…) become thin wrappers over `query`,
  `get` and `ensure`. The `issuesStore` mirror and `MODEL_TO_KEY` are removed.

## 4. Flows

### 4.1 Returning visit (local bootstrap)

1. The service worker serves `index.html` and the boot chunks from its cache.
2. The inline boot script applies the theme, dark mode and sidebar width from `localStorage`.
3. The engine opens `clyra_databases`, finds the workspace database with the current schema hash, and
   reads every complete model into the store. No network has been used yet, and the app renders.
4. The connection opens the WebSocket with `cursor = lastSyncId`. The hub sends what was missed. The
   resolver applies it. A 401 sends the user to sign in.
5. The transaction queue replays any stored transactions not yet confirmed.

### 4.2 First visit, or a schema change (full bootstrap)

1. `GET /sync/bootstrap?type=full&onlyModels=<instant models>&teams=<your teams>` streams NDJSON from
   one snapshot, ending with `{lastSyncId, syncGroups, counts}`.
2. Persistence writes the rows in chunks, in a worker if parsing shows up in the measurements (§6).
3. The store is filled, the cursor set, and the WebSocket opened as in 4.1.

### 4.3 An edit

1. The UI calls `engine.transact(ops, apply)`. `apply` changes the store's optimistic layer at once.
2. The queue writes `{clientTxId, batchIndex, ops (with previous values)}` to `_transactions`.
3. At the end of the tick, the queue sends every new transaction in one `POST /sync/mutate`, one
   request in flight at a time.
4. The server's answer gives a sync id per transaction. The transaction settles when the resolver
   has applied deltas up to that id, then it is removed from `_transactions`.
5. A refusal rolls back its optimistic change and rejects the promise with the server's message.

### 4.4 A change from someone else

1. The hub sends a delta packet to the connections whose groups match.
2. The leader tab's resolver applies it under one lock: group changes (which may start a partial
   bootstrap), then IndexedDB (relaxed durability), then the store (rebasing pending updates), then
   the cursor, then the waiting transactions. It relays the packet to the other tabs, which apply it
   to their stores.

### 4.5 Loading on demand

1. A component asks for an issue's comments (`useComments(issueId)` calls `engine.ensure`).
2. The loader checks the covering keys: `comment.issueId:<id>`, `comment.team:<teamId>`. If one is
   stored, the rows are already in the store.
3. Otherwise it collects the key with others requested in the same tick, sends one
   `GET /sync/batch?keys=…`, writes the rows to IndexedDB and the store, and records the keys.
4. Deltas keep loaded subsets current. Deltas for subsets that aren't loaded are skipped, except
   where a covering key now applies.

### 4.6 A screen the store doesn't serve

Search, the archive page, audit log pages and admin settings use typed GraphQL queries through
TanStack Query, so caching and refetching work as they do today with REST. Their results are not
written into the store.

## 5. What GraphQL is for, and what it isn't

Linear sends its writes as batched GraphQL mutations because its public API is GraphQL, and its app
reuses it. Its bootstrap, batch loads and deltas are REST and WebSocket endpoints under `/sync`, not
GraphQL. Clyra copies that split:

| Path                         | Protocol                                                                | Why                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Bootstrap, batch, deltas     | `/sync/*` NDJSON and WebSocket (unchanged)                              | Streams of rows; GraphQL adds parsing cost and nothing else                                        |
| App writes                   | `/sync/mutate` transactions (unchanged)                                 | Exactly-once by `clientTxId`, ordered, settled by sync id; a GraphQL envelope wouldn't add to that |
| Reads the store doesn't hold | **GraphQL** `/graphql`                                                  | One typed schema, fields chosen per screen, batching with DataLoader                               |
| Public API                   | **GraphQL** `/graphql`, with personal API keys                          | What Linear offers; one schema for the app and for integrations                                    |
| REST v1                      | Kept for auth, uploads, webhooks and existing clients; no new endpoints | No breaking change for current API users                                                           |

GraphQL mutations for API users call the same commands as `/sync/mutate`, so there is still one write
path.

## 6. Performance budget

The targets are those in [03 §12](03-sync-engine.md#12-measuring): under 16 ms from an edit to paint,
under 50 ms to switch a view, under 500 ms for a returning visit, under 3 s for a first visit, on
5,000 issues with 4× CPU throttling. Two places get a Web Worker only if the measurements show they
need one:

- **Bootstrap parsing and the first IndexedDB write** of a large workspace.
- **Reading IndexedDB at startup** for workspaces past about 20,000 issues.

The store itself stays on the main thread: React reads it synchronously, and a worker boundary on
every read would cost more than it saves.
