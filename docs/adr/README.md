# Architecture decision records

Format: context → decision → consequences. An accepted ADR is changed only by a new ADR that supersedes it.

| #                                               | Decision                                                                                                  | Status                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [0001](0001-typescript-modular-monolith.md)     | TypeScript modular monolith, one image with roles                                                         | Accepted                                                 |
| [0002](0002-custom-sync-engine.md)              | Build a Linear-style sync engine (Zero as fallback)                                                       | Proposed, pending week-1 spike                           |
| [0003](0003-postgres-only-dependency.md)        | Postgres is the only required dependency                                                                  | Accepted                                                 |
| [0004](0004-open-core-licensing.md)             | AGPL core + `ee/` under a commercial license, offline signed keys                                         | Accepted                                                 |
| [0005](0005-auth-better-auth.md)                | Better Auth for authentication; OIDC free, SCIM enterprise (SAML: see 0014)                               | Accepted                                                 |
| [0006](0006-ai-providers-and-credits.md)        | Claude via the Anthropic API, provider abstraction, credits ledger, BYOK                                  | Accepted (Phase 2)                                       |
| [0007](0007-cloudflare-edge.md)                 | Cloudflare at the edge for cloud, optional for self-hosters                                               | Accepted                                                 |
| [0008](0008-frontend-tanstack.md)               | TanStack Start (SPA mode) + TanStack libraries; TanStack DB as client store                               | Accepted                                                 |
| [0009](0009-redis-cache.md)                     | Redis/Valkey as an optional cache (sessions, rate limits); Postgres is truth                              | Accepted                                                 |
| [0010](0010-initiatives-in-core.md)             | Initiatives in the AGPL core; multi-parent nesting up to 5 levels; hidden from guests                     | Accepted                                                 |
| [0011](0011-personal-data-and-notifications.md) | Personal data syncs to the user group; notifications fanned out by the worker                             | Accepted                                                 |
| [0012](0012-audit-log-and-member-lifecycle.md)  | Audit log via commands and one auth-hook command; member suspension; usernames                            | Accepted                                                 |
| [0013](0013-documents.md)                       | Documents organised by work; access on the root of each tree; Yjs comment anchors                         | Accepted                                                 |
| [0014](0014-sso-in-core.md)                     | OIDC and SAML sign-in in the AGPL core, one provider each per server; SCIM stays in `ee/`                 | Accepted                                                 |
| [0015](0015-graphql-api.md)                     | GraphQL (Yoga + Pothos) for reads the store does not hold and the public API; sync stays on `/sync`       | Proposed                                                 |
| [0016](0016-local-first-client.md)              | Local-first client: model registry, fine-grained store, IndexedDB, persisted transactions, service worker | Proposed                                                 |
| [0017](0017-rust-backend.md)                    | The backend is Rust (axum, sqlx, async-graphql, yrs); Node only as a browser build tool                   | Accepted; supersedes 0001 and 0005 once the port is done |
