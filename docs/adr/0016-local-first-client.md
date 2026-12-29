# ADR-0016: A local-first client: fine-grained store, IndexedDB, persisted transactions, service worker

**Status:** Proposed · 2026-12-29

## Context

ADR-0002 chose a Linear-style sync engine and ADR-0008 chose TanStack DB as the client store. The
server side was built that way. The browser side wasn't finished:

- Every change copies a whole model array into one TanStack Store, so all of its readers recompute.
  This is the likely cause of the lag at 500+ issues.
- Nothing is saved in the browser, so every reload downloads the workspace again.
- Changes not yet sent are lost on reload.
- All comments of all loaded issues load at startup.
- There's no service worker, so a returning visit can't start without the network.

[Design 03](../design/03-sync-engine.md) compares this with Linear and sets the targets.
[Design 04](../design/04-core-engines.md) lays out the parts.

## Decision

1. **A model registry in `@clyra/domain`** declares every synced model:
   - its load strategy (`instant`, `partial`, `lazy`, `explicitlyRequested` or `local`)
   - its sync group, indexes, references and covering keys

   The server's bootstrap and batch loaders, the client store and the IndexedDB layout are generated
   from it. Its hash is the schema version.
2. **The UI reads TanStack DB collections directly,** through live queries and indexes, not through a
   copy in TanStack Store. A change touches only the rows and indexes it changes. If the store
   benchmark (plan 08, CE1) shows TanStack DB live queries miss the targets at 20,000 issues, we
   build our own object pool with per-row subscriptions instead, and this ADR is revised.
3. **IndexedDB holds confirmed rows,** one database per (user, workspace), listed in a
   `clyra_databases` registry. Each workspace database has:
   - one store per model, with its indexes
   - a `<model>_partial` store per partial model, listing which subsets are loaded
   - `_meta` and `_transactions`

   Only the leader tab writes. Delta writes use relaxed durability, since the server can resend them.
   A returning visit bootstraps from IndexedDB and catches up from its cursor.
4. **Issues load per team** (your teams at startup, other teams when opened) and **comments per issue**,
   through a batch loader that checks covering keys first and sends the keys of one tick together.
5. **Transactions are persisted** to `_transactions` before they are sent, and replayed after a reload.
   The server already runs each `clientTxId` exactly once.
6. **A service worker caches the app shell** (HTML, JS, CSS, fonts), never data. A returning visit
   renders from the stored workspace first and authenticates on the first sync call.
7. **Every engine lives in a package.** `@clyra/sync-client` (pool, transaction queue, resolver,
   loader, local database, connection), `@clyra/sync-react` (hooks), `@clyra/client-models` (model
   actions: ops plus the optimistic change), `@clyra/graphql-client` and `@clyra/app-shell` (service
   worker, boot script). `apps/web` holds routes and feature UI only, and never touches IndexedDB,
   the WebSocket, `/sync` or the store's collections. Layout and boundaries: design 04 §3.
8. **Model stores hold confirmed data only.** An optimistic edit lives in memory and in
   `_transactions`; bootstrap, batch loads and deltas write the model stores.
9. **Writes stay on HTTP** (`POST /sync/mutate`), as Linear's do. The WebSocket carries server packets
   only.
10. **Signing out deletes the user's databases.** If the browser refuses storage, the engine runs in
    memory as it does today.

## Consequences

- \+ Linear's behaviour: views and edits never wait for the network, reloads are near-instant, and
  offline edits survive a reload.
- \+ The bootstrap shrinks to the user's teams, without comments.
- − Workspace data rests unencrypted in the browser profile, as with Linear. Signing out clears it.
  Whether self-hosters can turn it off is an open question (design 03 §14).
- − Two copies of the truth on the client (memory and IndexedDB) that must stay in step. The
  resolver writes both under one lock, and the cursor is stored with the rows.
- − Schema changes now have a client side: a new hash rebuilds the local database with a full
  bootstrap.
