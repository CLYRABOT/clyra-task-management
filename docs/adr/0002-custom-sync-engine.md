# ADR-0002: Build a Linear-style sync engine, with Zero as fallback

**Status:** Accepted · 2026-12-23. The M0 spike passed all four criteria ([results](../../spikes/sync/RESULTS.md)).

## Context

Speed is the main way Clyra beats Plane, and Linear's speed comes from its local-first sync engine. Plane syncs work items over plain REST. Options:

| Option                                  | For                                                                                                                                                                                                                                                | Against                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Custom (Linear-style)**               | Fits our permission model (sync groups from one policy engine). No extra service: Postgres + our Node process. Full control of bootstrap size, offline queue and agent activity streaming. Well documented by Linear talks and reverse-engineering | Months of work to harden. Correctness risk                                                                                                                                                                                                                                                              |
| **Zero (Rocicorp), 1.x, GA since 2026** | Mature, query-driven partial sync from the Replicache team                                                                                                                                                                                         | Needs a separate `zero-cache` service with a SQLite replica and Postgres logical replication (`wal_level=logical`). That's more containers and Postgres config for self-hosters, and on some managed Postgres plans logical replication is restricted. Permissions are expressed in its own query model |
| ElectricSQL                             | One container, Postgres logical replication, read-path sync                                                                                                                                                                                        | Writes go through our API anyway. Also needs logical replication. Uncertain company direction (unverified 2026 reports)                                                                                                                                                                                 |
| PowerSync                               | Mature, SQLite on the client                                                                                                                                                                                                                       | FSL-licensed open edition; a separate service; built mainly around a hosted model                                                                                                                                                                                                                       |

## Decision

Build a **narrow, server-authoritative** engine, as described in [system design §5](../design/01-system-design.md#5-the-sync-engine):

- per-workspace gapless `sync_id`
- sync groups
- NDJSON bootstrap with an eager/lazy split
- idempotent batched mutations through the command layer
- a WebSocket delta stream with Postgres NOTIFY fan-out
- field-level LWW plus client rebase
- Yjs only for rich text

**Spike (week 1) exit criteria.** All must pass, or we adopt Zero:

1. Two browsers converge after random concurrent edits plus offline/reconnect (harness with 3 simulated clients × 1,000 ops).
2. A mutation round trip under 100 ms locally, and remote delta delivery under 300 ms.
3. Bootstrap of a 10k-issue fixture under 3 s.
4. Revoking team access stops deltas and removes data on the client.

## Consequences

- \+ Self-hosted footprint stays at app + Postgres. Sync is a core competency we own.
- − Highest-risk component. It's kept behind `sync-client` / `sync-server` interfaces so a swap to Zero stays possible early on.
- − We maintain a correctness harness permanently.
