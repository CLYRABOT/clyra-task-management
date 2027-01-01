# Clyra backend in Rust: system design

**Status:** Draft for approval · 2027-01-01. Proposes [ADR-0017](../adr/0017-rust-backend.md). The work is
in [plan 09](../plan/09-rust-backend.md). The browser side is unchanged and stays in
[design 04](04-core-engines.md) and [plan 08](../plan/08-core-engines.md).

## 1. Goals and non-goals

**Goals**

- Every server process in Rust, one binary with roles, no JavaScript runtime in production.
- The same product rules: every business case the TypeScript tests state holds in Rust.
- The same wire formats, so the web app doesn't change at cut-over.
- The best-in-class crate for each job, each free and AGPL-compatible.
- Better numbers than today, measured: memory, latency under load, bootstrap time, fan-out.

**Non-goals**

- Rewriting the browser. It stays TypeScript (design 04).
- Changing the database schema as part of the port. Schema changes follow the usual
  expand → migrate → contract rule, separately.
- A new sync protocol. `/sync/*` keeps its formats; design 03 and 04 still apply.

## 2. Shape

```mermaid
flowchart LR
  Browser["Browser (TypeScript SPA)"]
  subgraph Binary["clyra (one Rust binary, role = all | web | worker)"]
    direction TB
    Http["axum router<br/>static SPA · /api/v1 · /api/auth · /graphql · /sync · /collab"]
    Cmd["clyra-commands<br/>every write"]
    Sync["clyra-sync<br/>bootstrap · batch · mutate · hub"]
    Gql["clyra-graphql"]
    Auth["clyra-auth"]
    Collab["clyra-collab (yrs)"]
    Jobs["clyra-jobs<br/>queue · outbox relay · cron"]
    Http --> Sync & Gql & Auth & Collab
    Sync --> Cmd
    Gql --> Cmd
    Collab --> Cmd
    Jobs --> Cmd
  end
  PG[("Postgres<br/>LISTEN/NOTIFY")]
  Valkey[("Valkey (optional cache)")]
  SMTP["SMTP"]
  Browser <--> Http
  Cmd --> PG
  Sync --> PG
  Jobs --> SMTP
  Http -.-> Valkey
```

Nothing changes in how data moves: commands write, append sync actions and emit outbox events in
one transaction; the hub wakes on `NOTIFY` and pushes deltas; the worker relays the outbox to jobs.

## 3. Crates

A Cargo workspace under `server/`, one crate per package today, with the same boundaries.

| Crate            | Replaces (TypeScript)       | Owns                                                                                   | Key crates                                                                 |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `clyra-domain`   | `packages/domain`           | Types, validation, pure rules, the filter AST and its evaluator, the model registry    | serde, garde, schemars, ts-rs, uuid (v7)                                   |
| `clyra-db`       | `packages/db`               | Pool, the migrator (advisory lock), query helpers, row types                           | sqlx                                                                       |
| `clyra-commands` | `packages/commands`         | Every write and permission check; sync actions; outbox events; audit                   | sqlx                                                                       |
| `clyra-richtext` | `packages/richtext`         | Our ProseMirror schema; JSON ↔ Yjs; JSON ↔ markdown; mention extraction                | yrs, pulldown-cmark                                                        |
| `clyra-sync`     | `packages/sync`             | NDJSON bootstrap streaming, `/sync/batch`, `/sync/mutate`, the WebSocket hub, presence | axum (ws), tokio                                                           |
| `clyra-graphql`  | (new; ADR-0015)             | Schema, resolvers over commands and read helpers, DataLoaders, limits                  | async-graphql                                                              |
| `clyra-api`      | `packages/api`              | REST v1, kept for existing clients; thin: parse → command → JSON                       | axum, utoipa (OpenAPI)                                                     |
| `clyra-auth`     | `packages/auth`             | Sessions, email codes, OAuth, OIDC, SAML, passkeys, rate limits, API keys              | argon2, scrypt, webauthn-rs, openidconnect, oauth2, samael, tower_governor |
| `clyra-collab`   | `packages/collab`           | The Hocuspocus protocol on yrs; load and save through commands                         | yrs                                                                        |
| `clyra-jobs`     | `packages/jobs`             | The job queue, the outbox relay, cron, the job handlers                                | sqlx, tokio                                                                |
| `clyra-email`    | `packages/email`            | SMTP and the templates                                                                 | lettre, minijinja                                                          |
| `clyra-cache`    | `packages/cache`            | The cache interface: Valkey, or in memory when it's down (ADR-0009)                    | fred, moka                                                                 |
| `clyra-config`   | `packages/config`           | Environment, validated at start; logging and tracing setup                             | figment, tracing-subscriber                                                |
| `clyra-server`   | `apps/server`               | The binary: roles, router, static SPA, health, graceful shutdown                       | axum, tower-http                                                           |
| `clyra-testing`  | `packages/commands/testing` | The business-case test kit (`a_world()`, `outcome()`), the Postgres test harness       | sqlx                                                                       |

Each crate follows the module rules in CLAUDE.md: `lib.rs` re-exports only, one folder per module,
and modules reach each other through their `mod.rs`. Crate dependencies are one-way, in the order
of the table: nothing depends on `clyra-server`, and `clyra-domain` depends on nothing of ours.

## 4. Key designs

### 4.1 Commands

```rust
pub struct CommandContext<'a> {
    pub db: &'a mut PgConnection,   // inside the command's transaction
    pub actor: Actor,               // user, API key or system, with workspace role
    pub now: OffsetDateTime,
}

pub async fn update_issue(ctx: &mut CommandContext<'_>, id: Uuid, patch: IssuePatch)
    -> Result<SyncedIssue, CommandError>;
```

- Inputs are `clyra-domain` types validated with garde. `CommandError { code, message, field }` maps
  to HTTP 400/403/404/409 as today.
- Each command runs in one transaction; nested commands use savepoints, as `updateIssue` does today.
- `append_sync_actions(ctx, groups, actions)` does
  `UPDATE workspace SET last_sync_id = last_sync_id + n` and inserts the actions: the same gapless
  per-workspace order.
- `emit(ctx, event)` writes the outbox row in the same transaction.

### 4.2 Sync

- Bootstrap streams NDJSON straight from a cursor over one `REPEATABLE READ` snapshot, with no
  buffering, so memory stays flat at any workspace size.
- The hub keeps one Postgres `LISTEN` connection per process and a `tokio::broadcast` channel per
  workspace. Each socket task filters by its groups and writes with backpressure: a client that
  falls too far behind gets `rebootstrap`, not unbounded memory.
- `/sync/mutate` runs each transaction through commands and records `client_transaction` for
  exactly-once, as today.

### 4.3 Auth

- **Session compatibility.** The Rust side reads the same `session`, `account`, `user`, `passkey` and
  SSO tables and the same cookie, so nobody is signed out at cut-over. Better Auth's password hashes
  (scrypt) are verified, and rehashed with argon2id on the next sign-in.
- Sign-in methods kept: email code, password where enabled, Google, OIDC and SAML (ADR-0014),
  passkeys, plus personal API keys for the public API.
- Rate limits on auth routes with tower_governor, backed by Valkey when present.

### 4.4 Collab

yrs holds each open document. The server speaks the Hocuspocus wire protocol (auth, sync steps,
updates, awareness, stateless messages, document name on each message), so `@hocuspocus/provider` in
the browser keeps working. Documents load and save through commands (`rich_doc`), debounced as today.

### 4.5 Rich text

Server-side conversions (markdown for emails and the API, mention extraction, Yjs ↔ JSON for
snapshots) are ported to `clyra-richtext`. Before the TypeScript version is deleted, a fixture set
is generated from it: a corpus of documents covering every node and mark (tables, math, details,
mentions, emoji, code blocks, images), with their JSON, Yjs update bytes and markdown. The Rust
crate must reproduce every fixture.

### 4.6 Jobs

A `job` table on Postgres with `FOR UPDATE SKIP LOCKED`, retries with backoff, an expiry, singleton
keys and cron schedules: what pg-boss gives us today. R0 decides between apalis's Postgres backend and
our own thin queue. Handlers stay idempotent. The outbox relay runs in the worker role only, and
during the migration only one server runs it.

### 4.7 Shared rules with the browser

```
clyra-domain ──ts-rs──────────▶ packages/domain/src/generated/types.ts     (wire types)
             ──schemars───────▶ packages/domain/src/generated/*.schema.json
                                 └─ codegen ─▶ generated Zod schemas for forms and optimistic checks
             ──fixtures───────▶ packages/domain/fixtures/*.json  (valid/invalid inputs, rule cases)
```

CI fails if the generated files are out of date. Both test suites run every fixture.

### 4.8 Tests

- **Business cases move with the code.** Each TypeScript test file becomes a Rust test module with
  the same `describe` and `it` sentences (`#[test] fn refuses_guests_outside_the_team()`), using
  `clyra-testing`. A command isn't ported until its cases pass.
- **Black-box parity.** A suite of HTTP and WebSocket cases runs against the running server (Node
  first, then Rust) to check that wire formats are identical, with one server swapped for the other.
- **End to end.** The Playwright suite in `/e2e` is unchanged and runs against the Rust server at
  each cut-over step.

## 5. Running it

- **Image:** a multi-stage build that compiles `clyra-server` with the web SPA embedded or copied in.
  The result is a distroless or scratch image holding one binary and the static files.
- **Roles:** `CLYRA_ROLE=all|web|worker` as today. `web` serves HTTP, sync and collab; `worker` runs
  jobs, the outbox relay and cron.
- **Dev:** `cargo watch` (or `bacon`) for the server, `pnpm dev:web` for Vite, which proxies `/api`,
  `/sync`, `/graphql` and `/collab` to it.

## 6. Targets

Recorded against today's Node server in R0, then checked at each cut-over:

| Measure                                       | Target vs Node |
| --------------------------------------------- | -------------- |
| Resident memory, idle and with 1,000 sockets  | ≤ 1/4          |
| `/sync/mutate` p99 under 200 writes/s         | ≤ 1/2          |
| Bootstrap of 20,000 issues, time to last byte | ≤ 1/2          |
| Delta fan-out to 1,000 sockets, p99           | ≤ 1/2          |
| Production image size                         | ≤ 1/5          |
| Cold start to ready                           | ≤ 1/2          |

## 7. Risks and how R0 retires them

| Risk                                                  | Spike in R0                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| Existing sessions, passwords or passkeys stop working | Verify a Better Auth session cookie, a scrypt hash and a stored passkey in Rust |
| Rich text doesn't round-trip exactly                  | Port JSON ↔ Yjs and JSON → markdown for a fixture corpus                        |
| The web editor can't talk to the Rust collab server   | Edit one document from the current web client against a Rust Hocuspocus server  |
| SAML support in Rust is less mature                   | Sign in through one SAML IdP with samael; keep a fallback plan                  |
| Streaming bootstrap is slower than hoped              | Stream 20,000 issues with sqlx and compare with Node                            |
