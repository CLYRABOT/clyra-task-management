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

In development, run it next to `pnpm dev` on another port, e.g. `CLYRA_PORT=3001 cargo run`. It
checks the cookies Better Auth signs, so give it the same `CLYRA_SECRET_KEY` and `CLYRA_URL` as
the Node server, or every sync request is a 401.

| Crate           | Replaces                    | Has so far                                                                     |
| --------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `clyra-config`  | `packages/config`           | every env variable and rule; JSON or pretty logs                               |
| `clyra-db`      | `packages/db`               | lazy pool; the Drizzle migrations, applied as Drizzle applies them             |
| `clyra-domain`  | `packages/domain` (rules)   | roles, sign-in restrictions, document access, sync protocol constants          |
| `clyra-auth`    | `packages/auth` (reading)   | Better Auth session cookie and session row                                     |
| `clyra-sync`    | `packages/sync`             | `/sync/bootstrap` (streamed NDJSON) and `/sync/batch`                          |
| `clyra-testing` | `packages/commands/testing` | a fresh database per test                                                      |
| `clyra-server`  | `apps/server`               | roles, `/healthz`, `/readyz`, security headers, request ids, graceful shutdown |

Each crate keeps `lib.rs` to re-exports and one folder per module. Tests are business cases, as in
the TypeScript packages, in each crate's `tests/` folder.
