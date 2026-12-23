# ADR-0009: Redis/Valkey as an optional cache

**Status:** Accepted · 2026-12-23 · Implements the "optional, behind interfaces" part of ADR-0003

## Context

ADR-0003 keeps Postgres as the only required service. The founder wants Redis in the stack now, so the cloud
edition and larger self-hosted installs get shared state across servers and fewer database round trips on the
hottest path: the session lookup on every authenticated request.

## Decision

- `packages/cache` exposes one `Cache` interface (get/set/delete with TTL, atomic increment, read-through
  `remember`, prefix delete). `redisCache` uses ioredis; `memoryCache` is the in-process fallback.
- `REDIS_URL` (redis:// or rediss://) enables it. Development defaults to the Valkey container in
  `compose.dev.yaml`. Production without `REDIS_URL` uses the memory cache, so Redis stays **optional**.
- We run **Valkey** (BSD-3, Redis-compatible). Any Redis 7+ works too; nothing Valkey-specific is used.
- First users, through Better Auth's secondary storage:
  - Session lookups are cached in Redis. Sessions are **also written to Postgres** (`storeSessionInDatabase`),
    and verification/reset tokens stay in Postgres only (`verification.storeInDatabase`).
  - Auth rate-limit counters live in Redis, so limits hold across several servers.
- **Postgres is the source of truth. Everything in Redis must be safe to lose.**
- Failure handling: every cache call fails soft and falls back to Postgres. While Redis is known to be down,
  calls fail immediately instead of waiting on reconnects. Rate limiting fails open. If a delete (sign-out,
  revoke, password reset) missed Redis, the auth namespace is cleared when Redis comes back, so a revoked
  session can't reappear.
- No server-side caching of issue data: the sync engine already serves reads from the client's local store.
  Future users of the cache: the sync fan-out bus between servers, bootstrap snapshots, API rate limits.

## Consequences

- \+ Shared rate limits and a cheaper session check on multi-server installs; one setting to turn on.
- \+ Losing Redis signs nobody out and breaks no flow (tested by running the e2e suite with Valkey stopped).
- − One more container in development and the recommended production setup.
- − During a network partition where only some servers reach Redis, a session revoked through a server that
  couldn't reach Redis stays usable on the others until that server reconnects and clears the cache.
