# Sync spike results (M0, ADR-0002 / ADR-0008)

**Date:** 2026-12-23 · **Branch:** `spike/sync` · **Verdict: PASS. Keep the custom sync engine; TanStack DB is the client store.**

Environment: one Linux dev machine, Node 26, Postgres 17 in Docker, server and clients on localhost (no real network latency).
Add your real round-trip time to the latency numbers below.

## Exit criteria

| #   | Criterion                                                    | Target                | Result                                                                                                                        | Pass |
| --- | ------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | Clients converge after random concurrent edits + disconnects | 3 clients × 1,000 ops | 3×1,000: 0 mismatches. Then 3 runs of **5 clients × 2,000 ops** (~30k ops total): **0 mismatches** every run                  | ✅   |
| 2a  | Mutation round trip (local ack incl. own delta observed)     | < 100 ms              | 10k issues: **p50 4.2 ms, p95 9.0 ms** · 50k: p50 2.6 ms, p95 4.1 ms                                                          | ✅   |
| 2b  | Remote delta delivery (other client sees change)             | < 300 ms              | 10k: **p50 4.1 ms, p95 8.7 ms** · 50k: p50 2.5 ms, p95 3.9 ms                                                                 | ✅   |
| 3   | Bootstrap of 10k issues                                      | < 3 s                 | **63 ms** into TanStack DB (HTTP only 27 ms, 2.0 MB uncompressed) · 50k: 287 ms, 10.3 MB                                      | ✅   |
| 4   | Revoking team access stops deltas and removes data           | works                 | 5,000 issues removed from the client in **21 ms**; later edits to that team **not delivered** · 50k: 25,000 removed in 132 ms | ✅   |

## Client store (ADR-0008): TanStack DB

| Measurement                                        | Target  | 10k issues                                                  | 50k issues               |
| -------------------------------------------------- | ------- | ----------------------------------------------------------- | ------------------------ |
| Live-query update per change (filter + sort view)  | < 16 ms | **p50 0.40 ms, p95 0.92 ms**                                | p50 0.40 ms, p95 0.78 ms |
| Live-query initial build                           | —       | 40 ms (2,500 rows)                                          | 156 ms (12,500 rows)     |
| Heap per client                                    | —       | 6.4 MB                                                      | 28.3 MB                  |
| Offline edits stay applied and replay on reconnect | works   | ✅ (in-memory outbox, exercised by the convergence harness) |                          |
| Cold start from a local persisted replica          | —       | **not yet measured**                                        |                          |

TanStack DB's custom-sync collection API mapped directly onto our protocol:

- `sync()` runs bootstrap and then the WebSocket delta stream.
- `onInsert`/`onUpdate`/`onDelete` post to `/sync/mutate`, then wait until the transaction's `syncId` is observed in the stream (the same pattern Electric uses with `awaitTxId`).

## What we learned

1. **Per-workspace ordering via the `workspace.last_sync_id` row lock works.** No gaps, no reordering, and around 300–400 tx/s on one dev machine with an unoptimized write path (several round trips per transaction). That's far above what real teams generate.
2. **The client outbox must be ordered.** Concurrent HTTP requests would let a later edit commit before an earlier one. One in-flight batch at a time, retried idempotently by `clientTxId`, fixed this and also gives offline tolerance for free.
3. **Keep a server-confirmed shadow map on the client.** Deltas are applied against confirmed rows, never the optimistic overlay. TanStack DB keeps optimistic state separately, which made this clean.
4. **TanStack DB gotcha:** `subscribeChanges` without `includeInitialState` doesn't emit deletes for rows the subscriber was never sent. UI hooks pass it, so it's harmless, but our own subscriptions must too.
5. **TanStack DB suggests indexes** on large collections (`createIndex` on `team_id`, `status`). We'll add the ones views use.
6. **Bootstrap payload:** 2 MB per 10k issues uncompressed. Brotli/gzip plus the eager/lazy split (design §5.4) will cut this a lot.

## Not covered by the spike (moves into M1)

- Persistence and cold start from local storage. TanStack DB ships SQLite persistence (WA-SQLite on OPFS in the browser) and `@tanstack/offline-transactions` (durable outbox). These replace the plain IndexedDB plan in design §5.7 if they hold up in a real browser.
- A real browser run (Playwright) and multi-tab leader election.
- Cursor-too-old → re-bootstrap; schema-version reload; team moves (an issue changing team needs delete/insert for clients that lose or gain visibility).
- Rich text (Yjs) — separate channel by design.
- Production auth (the spike fakes users with a header).

## Reproduce

```sh
pnpm db:up
cd spikes/sync
node src/convergence.ts 5 2000          # criterion 1
node --expose-gc src/bench.ts 10000     # criteria 2–4 + client store
```
