# Core engines: plan

**Status:** Draft for approval
**Date:** 2026-12-29
**Based on:** [design 03](../design/03-sync-engine.md) (the target sync engine, compared with Linear),
[design 04](../design/04-core-engines.md) (the parts and their interfaces),
[ADR-0015](../adr/0015-graphql-api.md) (GraphQL) and [ADR-0016](../adr/0016-local-first-client.md)
(local-first client). Both ADRs are Proposed; this plan starts once they're accepted.

The goal is Linear's feel at 20,000 issues: every view and edit answers from the local store, reloads
don't download the workspace again, edits made offline survive a reload, and the screens the store
doesn't serve read from one typed GraphQL schema.

We measure before changing anything (CE1), then fix the store (CE2), because that is the likely cause
of today's lag and every later step builds on it. Each item is one PR-sized change with business-case
tests (`write-tests` skill) and passes the full gate. Items that change behaviour users can see also
get an e2e spec. After each step we record the numbers from design 04 §10 and compare a Performance
trace (switch views, change a status) with the same trace in Linear.

Every engine goes in a package (design 04 §3): `apps/web` ends with routes and feature UI only.

IDs: `CE1`, `CE2`… The design 03 item each one comes from is given in brackets.

---

## Stage A: measure, then fix the store

- [ ] **CE1 Instrumentation, seed and store benchmark** [SE1]. A `pnpm seed:large` script that creates a
      workspace with 20,000 issues, 5 teams, 100,000 comments and labels through the commands. `performance.mark`
      around bootstrap parse, replica apply and first list render, shown in a dev-only overlay. A
      benchmark in `packages/sync-client` comparing today's mirror, TanStack DB live queries and a
      plain object pool on: one field update, filtering 20,000 issues, opening a team list. Record the
      numbers in `docs/design/03-sync-engine.md` §12 and decide option A or B there.
      _Done so far:_ the Node benchmark (`pnpm --filter @clyra/sync-client bench`, results in 03
      §12.1), engine timings in `sync-client/perf`, and the dev panel (Ctrl+Alt+Shift+P) with React
      commit times and long tasks. _Still open:_ a committed seed script (`seed-demo.ts --issues N`
      is local only), the browser trace on a seeded workspace, and the choice between A and B.
- [ ] **CE2 Fine-grained store, `@clyra/sync-react` and `@clyra/client-models`** [SE2]. Create both
      packages over the current engine, with the dependency-cruiser rules from design 04 §3.2.
      Move screens onto `useQuery`/`useModel` and the model actions area by area (issues, comments,
      labels, projects, initiatives, cycles, documents, views, notifications), moving
      `features/issues/data/*` into the packages as they go. Remove `mirror()` and `issuesStore`
      when the last screen has moved. Lists and pages read collections through live queries with
      indexes (team, status, assignee, project, cycle, parent). A change re-renders only
      the components that read the changed rows. Targets from §12: an edit paints in under 16 ms at
      20,000 issues; no long task over 50 ms while scrolling.
      _Done so far:_ the browser numbers (CE1) showed the lag is React mounting rows (commits up to
      531 ms, long tasks up to 1 s) while the store copy stays under 1 ms. Rows and cards now mount
      their pickers only when someone reaches for a cell, and are memoised (`958691f`).
      `@clyra/sync-react` exists (`useRow`, `useRows`, `useRowsBy`) over row sources from
      `sync-client/pool` (`engine.source(model)`, with field indexes), with the dependency-cruiser
      rules from design 04 §3.2. `useIssue`, `useIssues`, `useSubIssues`, `useIssueByIdentifier` and
      `useIssueCountsByTeam` read it, and so do project and cycle issues and stats, the unread
      count, relations, picker previews, the create dialog and mention chips (`useRowsByIds`).
      _Next:_ the other models (states, teams, labels, users, comments…), the issue lookups object,
      then removing the mirror.
- [ ] **CE3 Model registry** [SE3]. `packages/domain/src/models/`: `defineModels` with load strategy,
      sync group, indexes, references and covering keys per model, and `SCHEMA_HASH`. Bootstrap,
      `/sync/batch`, the client collections and (later) the IndexedDB layout are built from it. Drop
      `MODEL_TO_KEY` and `STORED_MODELS`. A test fails if a table with a sync model isn't registered.

## Stage B: load less

- [ ] **CE4 Batch loader and partial comments** [SE4]. `sync-client/loader`: `ensure(key)` checks
      what is loaded, groups the keys of one tick into one `/sync/batch` call and marks them loaded.
      Comments and reactions become `partial` by issue; issues gain `commentCount`. Opening an issue
      loads its comments once; deltas for loaded issues apply as before.
- [ ] **CE5 Issues by team, older closed issues on demand** [SE5]. Bootstrap sends issues of the
      user's teams only; another team's issues load when it is opened. Closed issues older than 30
      days load page by page at the end of a list and in the archive (fixes the missing
      `closed_issues` caller).

## Stage C: keep it in the browser

- [x] **CE6 IndexedDB persistence and local bootstrap** [SE6]. `sync-client/local-db` with the
      layout from ADR-0016: `clyra_databases`, one database per (user, workspace), model stores,
      `<model>_partial`, `_meta`. Model stores hold confirmed data only. Only the leader tab writes; delta
      writes use relaxed durability.
      A returning visit loads from IndexedDB, renders, then catches up from `lastSyncId`. A new
      `SCHEMA_HASH` or a server `databaseVersion` change rebuilds the database. Sign-out deletes it.
      Falls back to memory when storage is refused.
      **Done:** `sync-client/local-db` (registry `clyra_databases`, one database `clyra_ws:<user>:<workspace>`
      per user and workspace with a `rows` store keyed by [model, id] and `_meta`; one store instead of one
      per model, so adding a model needs no IndexedDB upgrade). `engine/persist.ts` gathers the replica's
      confirmed changes for 100 ms and writes them with the cursor in one relaxed transaction; a failed
      write rewrites everything next time. The leader starts from the local copy and connects from its
      cursor (the server's `rebootstrap` still covers a cursor that is too old); followers still take a
      server snapshot, since the relay only carries what arrives after they open. A new
      `SYNC_SCHEMA_VERSION` ignores the old copy. Sign-out deletes every copy; signing in as another user
      deletes the previous account's. `<model>_partial` waits for CE4.
- [ ] **CE7 Persisted transactions** [SE7]. `sync-client/transactions`: each transaction is written to
      `_transactions` before it is sent and removed when the server confirms it. On reload it is
      replayed with the same `clientTxId`, so the server runs it once. A refusal rolls back and tells
      the user, as today.
- [ ] **CE8 Archive, unarchive and restore as sync ops** [SE8]. Move them from REST to
      `/sync/mutate` so they are optimistic and persisted like any other edit.

## Stage D: GraphQL

- [ ] **CE9 `@clyra/graphql` scaffold.** Package with `schema/`, `context/`, `server/` modules
      (package layout in CLAUDE.md). graphql-yoga mounted in Hono at `/graphql`; Pothos with the Zod
      plugin; DataLoaders per request; depth and complexity limits; introspection off in production
      for anonymous requests. dependency-cruiser: only `apps/server` imports it; it imports
      `commands`, `domain`, `db`, never `sync` internals. Confirm the licences and versions of the
      new dependencies when installing.
- [ ] **CE10 Context and auth.** The context comes from the Better Auth session or a personal API key
      with its scopes. Rate limits per key as on REST. Tests: a key without a scope is refused; a
      guest sees no more through GraphQL than through bootstrap.
- [ ] **CE11 Schema for the screens the store doesn't serve.** Search (issues, projects, documents),
      the team archive, issue and project history, audit log, admin settings. Query resolvers use the
      same visibility rules as bootstrap. Keyset pagination with Relay-style connections [SE10];
      document search gets an index.
- [ ] **CE12 `@clyra/graphql-client`.** A browser package with gql.tada documents and `fetch` through
      TanStack Query. Persisted queries in production builds.
- [ ] **CE13 Move REST reads over.** Screen by screen, the reads in CE11 move from `/api/v1` to
      GraphQL. The REST route stays until its screen has moved and it has a deprecation notice in
      the API docs.
- [ ] **CE14 Public API.** GraphQL mutations for API users that call the same commands as
      `/sync/mutate`. API docs page with the schema, auth and limits. Security review with the
      `owasp-security` skill.

## Stage E: startup and polish

- [ ] **CE15 `@clyra/app-shell`: service worker** [SE9]. Precache HTML, JS, CSS and fonts; never data
      or `/api`, `/sync`, `/graphql`. Check Vite 8 support of vite-plugin-pwa first; otherwise a small
      hand-written worker built by Vite. A new version activates on the next reload, with a "new
      version" prompt (`useAppUpdate`). Playwright specs for the offline table in design 04 §9.
- [ ] **CE16 Startup** [SE12]. As Linear does (03 §1.10, browser storage): a `splashScreenConfig`-like
      entry in `localStorage` (theme, sidebar width) read by the boot script, the signed-in user id
      so the app renders before it authenticates, and per-tab list state in `sessionStorage`
      (focused row, keyboard mode per route) restored on back and forward.
      Inline boot script that sets the theme from `localStorage` before the
      first paint; render from IndexedDB before authenticating, and authenticate on the first sync
      call; `modulepreload` for the entry chunks; font preload. Motion audit: only `transform` and
      `opacity`.
- [ ] **CE17 Web Workers, if measured** [design 04 §6]. Only if CE1's numbers show long tasks from
      bootstrap parsing or IndexedDB reads: move them into a worker (Comlink). The store stays on
      the main thread.
- [ ] **CE18 Undo and redo** [SE11]. Inverse ops from the transaction's `original` values; Ctrl+Z /
      Ctrl+Shift+Z. Needs an ADR for what can't be undone (deletes from others, permission changes).

---

## Open questions (yours to answer before CE1)

1. **Store option A or B** (design 03 §14). We recommend A (TanStack DB live queries) unless CE1's
   benchmark says otherwise.
2. **Closed-issue window.** Keep 30 days at bootstrap, or shorter?
3. **Data at rest.** Workspace data unencrypted in IndexedDB, as Linear does, cleared at sign-out.
   Should self-hosters be able to turn local storage off?
4. **Teams at startup.** Only the user's teams (recommended), or all visible teams?
5. **GraphQL scope.** Is a public GraphQL API in Phase 1, or only the app's non-sync reads (CE9–CE13)
   now and CE14 later?

Stage 2 of the [issues stabilization plan](07-issues-stabilization.md) (IS14–IS30) runs after CE2.
