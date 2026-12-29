# ADR-0015: GraphQL for reads the store doesn't hold and for the public API

**Status:** Proposed · 2026-12-29

## Context

Clyra's app reads synced data from its local store and writes through `/sync/mutate`. Everything else
goes through a hand-written REST API (`/api/v1`, about 100 routes): search, the team archive, settings,
admin screens, API keys. Each screen that needs data the store doesn't hold gets its own route and
its own response type, and API users get whatever shape that screen needed.

Linear's public API is GraphQL, and its app uses the same schema for requests that aren't sync.
Its bootstrap, batch loads and deltas are not GraphQL: they're `/sync` endpoints and a WebSocket
([design 04 §5](../design/04-core-engines.md#5-what-graphql-is-for-and-what-it-isnt)).

Options:

| Option                                | For                                                                                       | Against                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Keep REST only                        | Nothing to add                                                                            | A route per screen; no field selection for API users; unlike Linear's API             |
| **GraphQL beside REST** (chosen)      | One typed schema for the app's non-sync reads and the public API; Linear-compatible shape | A second API surface to secure and maintain while REST stays                          |
| GraphQL for everything, sync included | One protocol                                                                              | Streams of rows over GraphQL are slower and gain nothing; Linear doesn't do it either |

## Decision

- **A new server package, `@clyra/graphql`**, mounted in Hono at `/graphql`:
  - **graphql-yoga** for the server
  - **Pothos** for a code-first schema, with its Zod plugin so inputs use the `@clyra/domain` schemas
  - **DataLoader** per request against N+1 queries

  All three are free, MIT/ISC-licensed packages. Confirm their licences and versions when
  installing.
- **Resolvers call commands for writes and read helpers for reads.** Every check runs in
  `@clyra/commands`, as today. A query resolver uses the same visibility rules as bootstrap (the
  actor's teams and groups), so GraphQL can't show more than sync does.
- **What it serves:**
  - the app's reads that aren't synced: search, the archive page, history pages, audit log, admin
    settings
  - the public API, authenticated by the existing personal API keys and their scopes
- **What it doesn't serve:** bootstrap, batch loads, deltas and the app's writes stay on `/sync/*`.
  GraphQL mutations exist for API users and call the same commands.
- **Client:** typed documents with **gql.tada** (no code generation step), sent with `fetch` through
  TanStack Query. No GraphQL client cache: the store and TanStack Query already cache.
- **Limits:** query depth and complexity limits, persisted queries for the app in production, rate
  limits per API key as on REST, introspection off in production for anonymous requests.
- **REST v1 stays** for auth, uploads, webhooks and current API users. New read endpoints are
  GraphQL. A REST route is removed only once its screen has moved and it has had a deprecation notice.

## Consequences

- \+ One schema for app reads and the public API, shaped like Linear's.
- \+ Screens ask for the fields they show, and the schema types the client code.
- − Two API surfaces until REST reads are retired. Security review covers both (`owasp-security`
  skill), including depth limits and the visibility rule.
- − A new dependency category (a GraphQL server), so this ADR is required before adding it.
