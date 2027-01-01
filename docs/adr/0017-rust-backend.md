# ADR-0017: The backend is Rust; Node leaves the runtime

**Status:** Accepted · 2027-01-01, by the project owner's decision to start the port now; the R0
spikes in plan 09 still run, as risk checks along the way rather than a gate. Once the port is
complete it supersedes [ADR-0001](0001-typescript-modular-monolith.md)
(TypeScript modular monolith) and [ADR-0005](0005-auth-better-auth.md) (Better Auth), and changes how
[ADR-0015](0015-graphql-api.md) is built (async-graphql instead of graphql-yoga and Pothos).

## Context

Clyra's server is a TypeScript modular monolith on Node (ADR-0001): Hono, Drizzle, Better Auth,
pg-boss, Hocuspocus, about 31,000 lines and 1,100 tests. It works. We want the backend to be Rust
because:

- **Self-hosting.** One statically linked binary per role, no Node runtime, no `node_modules` in the
  image. The image and memory use shrink by roughly an order of magnitude.
- **Predictable latency.** No garbage-collector pauses in the WebSocket hub, bootstrap streaming or
  fan-out; steady memory per connection.
- **Correctness.** The type system and `sqlx` compile-time-checked queries catch at build time what
  tests catch today.

What Rust does **not** fix: the lag measured in CE1 is React rendering in the browser (store work
under 1 ms, bootstrap 233 ms). That work continues in plan 08, independent of this ADR.

## Decision

1. **Every server process is Rust.** HTTP, sync, GraphQL, auth, jobs, collab and email run in one
   Cargo workspace, built into one binary with roles (`CLYRA_ROLE=all|web|worker`, as today).
   No part of the server runs on Node, Bun or Deno, in production or in tests.
2. **The browser stays TypeScript.** It can't be otherwise for a web app. Node and pnpm remain
   **build tools only** (Vite, tests, lint); the production image has no JavaScript runtime. The
   Rust server serves the built SPA.
3. **Postgres stays the only required dependency** (ADR-0003), with the same schema. The Rust side
   adopts the existing 58 migrations and owns every migration after them.
4. **Libraries** (all MIT or Apache-2.0, or MPL-2.0 where noted, so AGPL-compatible; `cargo-deny`
   enforces licences in CI):

   | Area          | Crate                                                                                       |
   | ------------- | ------------------------------------------------------------------------------------------- |
   | Runtime, HTTP | tokio, axum, tower, tower-http                                                              |
   | Database      | sqlx (Postgres, compile-time-checked queries, migrations)                                   |
   | GraphQL       | async-graphql (with its axum integration, DataLoader, limits)                               |
   | Validation    | garde; schemars for JSON Schema export                                                      |
   | Serialization | serde, serde_json                                                                           |
   | Auth          | argon2 and scrypt (RustCrypto), webauthn-rs (MPL-2.0), openidconnect, oauth2, samael (SAML) |
   | Collab        | yrs (the Rust port of Yjs)                                                                  |
   | Jobs          | a Postgres queue (`FOR UPDATE SKIP LOCKED`); apalis evaluated in R0                         |
   | Cache         | fred (Valkey/Redis), moka (in-memory fallback)                                              |
   | Email         | lettre (SMTP), minijinja (templates)                                                        |
   | Observability | tracing, tracing-subscriber (JSON), opentelemetry (optional)                                |
   | Config        | figment                                                                                     |
   | Testing       | cargo-nextest, a per-test Postgres database or transaction                                  |

5. **Rules shared with the browser come from Rust.** Rust is the source of truth for wire types and
   validation. Build steps generate TypeScript types (ts-rs) and JSON Schemas (schemars), from which
   the browser's Zod schemas are generated. Rules the browser applies optimistically (an SLA clears
   the due date…) are covered by shared fixture files that both test suites run, so the two can't
   drift unnoticed. Compiling the domain crate to WebAssembly was considered and rejected for now:
   bundle size, startup cost, and form libraries that expect Zod.
6. **Wire protocols don't change for the browser.** `/sync/*`, `/api/v1`, `/api/auth` cookies and the
   Hocuspocus protocol at `/collab` keep their formats, so the web app needs no change at cut-over.
   GraphQL (ADR-0015) is built once, in Rust.
7. **The migration is route by route, behind one entry point, and ends with Node removed.** Both
   servers use the same database; per-workspace sync ids keep ordering correct whichever server
   writes. Each endpoint family moves to Rust only when its parity tests pass, and Node is deleted
   at the end (plan 09). We don't freeze the product for a big-bang rewrite.

## Consequences

- \+ One small binary per role; lower memory and steadier latency; compile-time-checked SQL.
- \+ A stricter boundary between server and browser, with generated types instead of shared source.
- − A large rewrite: about 31,000 lines and 1,100 tests, with product work slower while it runs.
- − Better Auth's features are rebuilt: sessions, email codes, OAuth, OIDC, SAML and passkeys. Its
  stored sessions, password hashes and passkeys must keep working (a spike in R0).
- − The rich-text converters (ProseMirror JSON ↔ Yjs ↔ markdown) and the Hocuspocus protocol are
  ported by hand and checked against fixtures from the TypeScript implementation.
- − For a while two servers run against one database. Only one of them runs jobs and the outbox
  relay at any time.
- − Contributors need Rust for the server and TypeScript for the browser.
