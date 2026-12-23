# ADR-0001: TypeScript modular monolith, one image with roles

**Status:** Accepted · 2026-12-23

## Context

The team is solo or very small. Self-hosters punish operational complexity: Plane's 13-container Compose file and its polyglot Python + Node stack are a recurring complaint. A local-first client and the server must share models, validation and the sync protocol.

## Decision

- TypeScript end to end (Node.js 26 LTS on the server, React SPA on the client) in a pnpm + Turborepo monorepo.
- A **modular monolith**: modules are packages with enforced import boundaries (`domain`, `commands`, `policy`, `sync-server`, `ai`, ...).
- One container image runs as `all`, `web` or `worker`.
- One write path: every surface calls `packages/commands`.

## Consequences

- \+ Shared Zod schemas give one source of truth for types, validation, OpenAPI and client models.
- \+ Small installs run one app container. Large installs scale `web` and `worker` separately.
- − CPU-heavy work (embeddings, big imports) has to stay in the worker role so it doesn't block the event loop on web nodes.
- − Module discipline relies on lint rules (dependency-cruiser), not network boundaries.

## Rust (considered, 2026-12-23)

A full Rust backend was considered and **deferred**:

- With local-first sync, the server is bound by the database and network, not CPU.
- Rust would lose shared code with the client (models, validation, the filter evaluator).
- Better Auth, Hocuspocus and pg-boss have no equally mature Rust equivalents.
- It would slow down a solo founder.

**Rule:** Rust is allowed where profiling shows a real hot spot, as Linear does. It runs either as a separate service behind an existing protocol (for example the sync fan-out) or as a napi-rs native module. Any Rust component needs its own ADR with the benchmark that justified it.
