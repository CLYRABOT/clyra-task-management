# Clyra backend (Rust)

The Rust rewrite of the server ([ADR-0017](../docs/adr/0017-rust-backend.md),
[design 05](../docs/design/05-rust-backend.md), [plan 09](../docs/plan/09-rust-backend.md)). It
takes over from the Node server route by route behind Caddy; until a route family has moved, Node
serves it.

```sh
cargo run                          # the clyra binary (reads the same env variables as Node)
cargo run -- migrate               # apply pending migrations and exit (same as pnpm db:migrate)
cargo test                         # DB tests run when DATABASE_URL is set; each test makes its own database
cargo clippy --all-targets -- -D warnings
cargo fmt --all
cargo deny check                   # licences: free and AGPL-compatible only
```

`pnpm dev` starts it on :3001 (`scripts/dev.ts`) with the repo's `.env`, like the Node server;
variables already set win over the file. It checks the cookies Better Auth signs, so both servers
need the same `CLYRA_SECRET_KEY` and `CLYRA_URL`. Vite sends it the routes that moved
(`/sync/bootstrap`, `/sync/batch`, `/sync/ws`) and fall back to Node while it is down. Without Cargo, the
script only says so and Node answers everything. On Windows, stop it before `cargo test`: a
running `clyra.exe` can't be rebuilt.

| Crate            | Replaces                    | Has so far                                                                     |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `clyra-config`   | `packages/config`           | every env variable and rule; JSON or pretty logs                               |
| `clyra-db`       | `packages/db`               | lazy pool; the Drizzle migrations, applied as Drizzle applies them             |
| `clyra-domain`   | `packages/domain` (rules)   | roles, sign-in restrictions, document access, workspace and team input, trees  |
| `clyra-commands` | `packages/commands`         | plumbing; workspaces with settings and invitations, members, profiles, teams   |
| `clyra-auth`     | `packages/auth` (reading)   | Better Auth session cookie and session row                                     |
| `clyra-api`      | `packages/api`              | the `/api/v1` routes of R3.2, for sessions and API keys (not serving yet)      |
| `clyra-sync`     | `packages/sync`             | `/sync/bootstrap` (streamed NDJSON), `/sync/batch`, the `/sync/ws` hub         |
| `clyra-testing`  | `packages/commands/testing` | a migrated database per test (from a template), `a_world()`, `outcome()`       |
| `clyra-server`   | `apps/server`               | roles, `/healthz`, `/readyz`, security headers, request ids, graceful shutdown |

Each crate keeps `lib.rs` to re-exports and one folder per module. Tests are business cases, as in
the TypeScript packages, in each crate's `tests/` folder.

## Parity suite

`parity/` holds black-box HTTP and WebSocket cases (Vitest) that reach a server only over the
wire, so they run unchanged against Node and Rust. Data comes from the Node commands, in the
database the server uses; sign-in is a session row with a cookie signed the way Better Auth signs it.

```sh
DATABASE_URL=postgres://… pnpm --filter @clyra/parity parity   # starts both servers, runs the cases on each
PARITY_URL=http://localhost:3001 DATABASE_URL=… CLYRA_SECRET_KEY=… pnpm --filter @clyra/parity test
```

The first form is what CI runs. A route family moves to Rust only once its cases pass on both; a
case states what the client relies on (status, body, headers, messages, close codes) as literals.
While the dev server holds `target/`, pass `CARGO_TARGET_DIR=target/check`.
