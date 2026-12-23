# ADR-0008: TanStack Start (SPA mode) and the TanStack library family for the frontend

**Status:** Accepted · 2026-12-23. The M0 spike selected **TanStack DB** as the client store ([results](../../spikes/sync/RESULTS.md)); persistence and cold start are verified in M1.

## Context

The founder chose to build the frontend on the TanStack ecosystem. The design requires:

- a local-first SPA where all reads come from the local replica;
- one write path through the command layer (design §6);
- a self-hosted footprint of app + Postgres (ADR-0003).

TanStack Start is a full-stack framework. Used naively, its server functions and SSR would add a second backend and a second Node server.

## Decision

**Framework: TanStack Start in SPA mode.**

- `tanstackStart({ spa: { enabled: true } })`: the build prerenders a static shell (`dist/client/_shell.html`) plus assets. The Clyra server serves them, with all unknown paths falling back to the shell. **No separate Start server runs in production.**
- App routes use `ssr: false`.
- **Rule: no `createServerFn` or Start server routes for application data.** Reads come from the sync engine or the Hono REST API, and writes go through `/sync/mutate` or REST, both of which call the command layer. This keeps one write path and one permission check.
- Later, selected public pages (shared views, public roadmaps, login) may use Start SSR if SEO or first paint needs it. That would need its own ADR, because it adds a Node SSR process.

**Libraries and where each is used:**

| Library        | Version (Dec 2026) | Use in Clyra                                                                                                                                           |
| -------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Start + Router | 1.17x              | App shell, file-based type-safe routes, search-param state for filters, code splitting, preloading on intent                                           |
| Query          | 5.x                | Server state that isn't synced: admin settings, lazily loaded history, search over archived data, REST calls                                           |
| DB             | 1.0 RC             | **Candidate client store** for synced data: collections fed by our sync engine, live queries for views, optimistic mutations with rollback (see below) |
| Table          | 9.x                | Issue list views: columns, grouping, sorting, selection (headless, our own markup)                                                                     |
| Virtual        | 3.x                | Virtualized issue lists and boards (10k+ rows)                                                                                                         |
| Form           | 1.x                | Create-issue modal, settings, onboarding, with Zod schemas from `packages/domain`                                                                      |
| Hotkeys        | 1.x                | Keyboard shortcuts and sequences (`g i`, `c`, `j`/`k`); our command registry wraps it                                                                  |
| Pacer          | 0.x (pre-1.0)      | Debounce/throttle (search input, presence), batching mutations per tick                                                                                |
| Store          | 0.x (pre-1.0)      | Small UI state shared outside React (command palette, selection), if needed                                                                            |
| Devtools       | 0.x                | Development only                                                                                                                                       |

Pre-1.0 libraries (Pacer, Store) are used behind thin local wrappers so an API change touches one file.

**Client store: TanStack DB vs MobX (decided in the M0 spike).** Design §5.7 assumed a MobX object graph, as Linear uses. TanStack DB offers:

- collections with a custom sync source;
- incremental live queries (differential dataflow), useful for filtering 10k issues;
- built-in optimistic transactions with rollback.

The spike implements the client side on TanStack DB first, fed by our sync protocol, and measures:

1. Live-query update time for a view over 10k issues (target under 16 ms per change).
2. Our offline queue and rebase working on top of DB's optimistic layer.
3. IndexedDB persistence and cold start from the local replica.
4. Memory use at 10k and 50k issues.

If TanStack DB meets these, it replaces MobX in §5.7. If not, we use MobX and keep TanStack DB in mind for later.

## Consequences

- \+ One coherent, type-safe ecosystem. Routes, search params, forms and tables share inferred types.
- \+ The production footprint is unchanged: a static shell served by the Clyra server.
- − TanStack DB is a release candidate. We depend on its custom-collection API, which may change before 1.0. It is isolated in `packages/sync-client`.
- − The rule against server functions for data must be enforced in review. It is easy to break because Start makes them convenient.
