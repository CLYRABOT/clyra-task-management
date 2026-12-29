# Clyra system design

**Status:** Draft v0.4 for review
**Date:** 2026-12-23
**Changes in v0.2:** the AI layer, agents and the MCP server move to **Phase 2**. The MVP is the core tracker only (see §1.3).
**Changes in v0.3:** Node.js 26 LTS; Rust allowed for measured hot spots only ([ADR-0001](../adr/0001-typescript-modular-monolith.md)); Cloudflare at the edge ([ADR-0007](../adr/0007-cloudflare-edge.md)); custom fields and issue templates move into Phase 1; WebSocket keepalive; Appendix A compares Clyra's stack with Linear's.
**Changes in v0.4:** frontend on TanStack Start (SPA mode) and the TanStack library family; TanStack DB vs MobX for the client store is decided in the M0 spike ([ADR-0008](../adr/0008-frontend-tanstack.md)).
**Inputs:** [docs/research/01-market-research.md](../research/01-market-research.md)
**Decision records:** [docs/adr/](../adr/)

---

## 1. What we are building

Clyra is an issue tracker and project planner for software teams. It aims to feel as fast as Linear, run on the customer's own server with one command, and include Claude-powered AI that admins can govern.

The research reduced the product to three promises. The architecture serves them in this order:

1. **Fast.** Every interaction feels instant: reads come from a local replica, writes apply optimistically, and changes arrive in real time.
2. **Easy to run.** Self-hosting is first-class, not an afterthought. One image, Postgres as the only required dependency, safe upgrades, and the same code for cloud and self-hosted.
3. **Governed AI (Phase 2).** Claude acts through the same permissions as a human. Every model call is metered, capped and audited. It comes after the core tracker is solid.

### 1.1 Goals

| #   | Goal                        | Measure                                                                                                                                                |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1  | Instant UI                  | Local interactions (open issue, change status, filter) render in under 50 ms. A mutation reaches other clients in under 500 ms p95 on the same install |
| G2  | Offline tolerance           | Read everything already synced, and queue edits while offline. Edits replay on reconnect                                                               |
| G3  | Small footprint             | A 25-person team runs on 2 vCPU / 2 GB RAM with 2 containers (app + Postgres)                                                                          |
| G4  | One codebase, every edition | Community, paid self-hosted and cloud ship the same artifact. A license key unlocks features                                                           |
| G5  | Safe upgrades               | `docker compose pull && up -d` upgrades any version to the latest without manual steps or skipped versions                                             |
| G6  | Governable AI (Phase 2)     | Per-workspace and per-agent caps, a ledger of every call, BYOK, and an off switch                                                                      |
| G7  | Enterprise path             | SSO (OIDC → SAML), SCIM, audit log and RBAC slot in without rewriting core code                                                                        |

### 1.2 Non-goals for the MVP

- Native mobile apps. A PWA comes in v1, native apps later.
- A plugin marketplace.
- Mixing in general-purpose wiki or chat (Huly's lesson: all-in-one scope kills focus). Documents are organised by
  work: personal, workspace, team, project, initiative or issue, nested up to 5 levels (ADR-0013), not a free-form wiki.
- **Any AI features**: no LLM calls, embeddings, credits ledger, agents or MCP server. These are Phase 2 (§8).
- Hosted coding-agent sandboxes.
- Multi-region active-active cloud.

### 1.3 Phases

| Phase                                   | Focus                                           | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1: MVP**                        | A solid, fast core tracker people can self-host | Workspaces, teams, workflows, issues (sub-issues, relations, labels, priority, estimates), projects + milestones, cycles, triage, inbox/notifications, views + filters, command palette + keyboard, comments + rich text, **custom fields, issue templates**, local-first sync + offline, search, REST API + webhooks, GitHub integration, importers (Linear, Jira CSV, GitHub), OIDC login, Docker Compose install, backups, safe upgrades |
| **Phase 2: AI + agents**                | Claude built in, governed                       | AI layer (§8.1–8.3), credits ledger, BYOK, duplicate detection, triage suggestions, drafts and summaries, MCP server (§8.5), agents as teammates (§8.4)                                                                                                                                                                                                                                                                                     |
| **Phase 3: paid launch and enterprise** | Revenue                                         | License keys, cloud multi-tenant, dashboards, SAML, SCIM, audit export, Helm, AI Gateway, air-gapped bundle                                                                                                                                                                                                                                                                                                                                 |

Phase 1 still keeps the **hooks** that make Phase 2 cheap to add, because they're needed for the core anyway:

- the `principal` supertype (users now; agents later, without a migration)
- one command layer for every write
- the outbox for side effects
- the `description_md` markdown snapshot
- `actor_id` on history and sync actions

Nothing in Phase 1 calls a model or depends on an AI provider.

---

## 2. Architecture at a glance

```mermaid
flowchart LR
  subgraph Client["Browser / PWA / Desktop"]
    UI[React UI] --> Store[Reactive object graph]
    Store <--> IDB[(IndexedDB replica + tx queue)]
  end

  subgraph App["clyra app image (one Node.js process per role)"]
    API[HTTP API<br/>REST + OpenAPI]
    SYNC[Sync service<br/>bootstrap / mutate / WebSocket]
    COLLAB[Collab service<br/>Yjs rich text]
    MCP[MCP server]
    AUTH[Auth<br/>sessions, OIDC, OAuth apps]
    WORKER[Worker<br/>jobs, outbox, AI, webhooks]
  end

  subgraph Data["Data"]
    PG[(PostgreSQL 16+<br/>data, sync log, jobs,<br/>FTS, pgvector)]
    FILES[(Files: local disk or S3)]
    REDIS[(Valkey/Redis<br/>optional fan-out)]
  end

  subgraph External["External"]
    LLM[Anthropic API / Bedrock / Vertex /<br/>OpenAI-compatible / local]
    GW[Clyra AI Gateway<br/>optional, for self-hosted credits]
    GH[GitHub / GitLab / Slack]
    AGENTS[External agents<br/>Claude Code, Cursor, ...]
  end

  Store <-- "mutations + deltas" --> SYNC
  UI --> API
  UI <--> COLLAB
  API & SYNC & COLLAB & MCP & AUTH --> PG
  WORKER --> PG
  WORKER --> LLM
  WORKER -.-> GW
  WORKER <--> GH
  AGENTS --> MCP
  SYNC -.-> REDIS
  API --> FILES
```

> **Phase note:** the diagram shows the full target architecture. In Phase 1 (MVP) the MCP server, the AI provider connections and the AI Gateway are not built. The worker handles jobs, the outbox, webhooks and integrations only.

**Shape:** a **modular monolith** in TypeScript. It ships as a single container image that runs in one of three roles:

| Role     | Runs                                                      | Default deployment                        |
| -------- | --------------------------------------------------------- | ----------------------------------------- |
| `all`    | Every service in one process                              | Small installs (default in Compose)       |
| `web`    | API, sync, collab, MCP, auth, static SPA                  | Scale horizontally behind a load balancer |
| `worker` | Job runner, outbox relay, AI jobs, webhooks, integrations | Scale independently                       |

A small install is **three containers: `frontend` (Caddy: web app and proxy), `backend` and `postgres`**, plus a reverse proxy for TLS. Plane needs 13; that gap is a selling point.

Module boundaries are enforced in code (package imports), not by the network. That gives a small team microservice-style separation without microservice operations. Any module can be split out later if profiling demands it.

---

## 3. Technology choices

The one hard constraint is TypeScript end to end, so client and server share models, validation and the sync protocol.

| Concern                      | Choice                                                                                                                                         | Why                                                                                                                                                                                           | Alternatives considered                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Runtime                      | Node.js 26 LTS                                                                                                                                 | Mature, matches Linear's proven stack, best ecosystem for Yjs, auth and MCP                                                                                                                   | Bun (faster, but less battle-tested for long-lived WebSocket servers in production); Rust for the whole backend (see ADR-0001) |
| Hot paths (only if measured) | Rust, as a separate service or a napi-rs native module                                                                                         | Linear's approach: Rust kept to a small, contained part. Candidates: sync fan-out, bootstrap serialization, importers                                                                         | —                                                                                                                              |
| Edge (cloud only)            | Cloudflare: DNS, CDN, WAF, R2, Turnstile                                                                                                       | Fast global first load and protection for the cloud edition; never required by the self-hosted product ([ADR-0007](../adr/0007-cloudflare-edge.md))                                           | —                                                                                                                              |
| Monorepo                     | pnpm workspaces + Turborepo                                                                                                                    | Standard, fast, used by Plane, Cal.com and Twenty                                                                                                                                             | Nx                                                                                                                             |
| HTTP framework               | Hono (Node adapter)                                                                                                                            | Small, fast, Web-standard Request/Response, first-class OpenAPI via `@hono/zod-openapi`                                                                                                       | Fastify, NestJS (too heavy for a solo team)                                                                                    |
| Validation and contracts     | Zod                                                                                                                                            | One schema → runtime validation, TS types, OpenAPI and client models                                                                                                                          | Valibot, TypeBox                                                                                                               |
| Database                     | PostgreSQL 16+ (17 recommended)                                                                                                                | The only required dependency. It also carries the sync log, job queue, FTS and vectors                                                                                                        | —                                                                                                                              |
| Query layer                  | Drizzle ORM + SQL migrations                                                                                                                   | Typed, close to SQL, plain-SQL migrations we can review and order                                                                                                                             | Kysely, Prisma (heavier engine, weaker raw-SQL control)                                                                        |
| Jobs                         | pg-boss                                                                                                                                        | Postgres-backed queue, cron, retries. No Redis needed                                                                                                                                         | graphile-worker, BullMQ (needs Redis)                                                                                          |
| Realtime transport           | WebSocket (`ws`)                                                                                                                               | Bidirectional and simple. SSE fallback if a proxy blocks WS                                                                                                                                   | Socket.IO                                                                                                                      |
| Cross-node fan-out           | Postgres `LISTEN/NOTIFY`, with Valkey/Redis pub/sub as an option                                                                               | Zero extra dependency at small scale                                                                                                                                                          | NATS                                                                                                                           |
| Auth                         | Better Auth                                                                                                                                    | Self-hostable TypeScript library on our own Postgres. Has organization, OIDC and OAuth-provider plugins, and SAML SSO and SCIM plugins for the enterprise edition                             | Lucia (deprecated), Auth.js, Keycloak (extra service)                                                                          |
| Rich text                    | Tiptap (ProseMirror) + Yjs, collab via Hocuspocus embedded in the web role                                                                     | Industry standard, CRDT only where truly concurrent editing happens                                                                                                                           | Lexical                                                                                                                        |
| Frontend                     | TanStack Start in SPA mode (React 19, Vite, TanStack Router)                                                                                   | Static shell served by the Clyra server, file-based type-safe routes, SSR available later for public pages. No Start server functions for data ([ADR-0008](../adr/0008-frontend-tanstack.md)) | Plain Vite + Router; Next.js (server rendering fights local-first)                                                             |
| Client state                 | Custom sync client feeding **TanStack DB** collections (candidate) or a MobX object graph (fallback); TanStack Query for unsynced server state | Live queries and optimistic transactions built in; MobX is Linear's proven model. Decided by the M0 spike                                                                                     | Zustand + normalized maps, signals                                                                                             |
| Client storage               | IndexedDB (via `idb`)                                                                                                                          | Available in every browser and the PWA                                                                                                                                                        | SQLite-WASM/OPFS (keep as a future option)                                                                                     |
| UI kit                       | Tailwind CSS v4 + Radix primitives + our own design system                                                                                     | Accessible primitives, full control of the look                                                                                                                                               | shadcn/ui as a starting point for components                                                                                   |
| UI building blocks           | TanStack Table, Virtual, Form, Hotkeys, Pacer                                                                                                  | Headless and type-safe: issue tables, virtualized 10k-row lists, forms with shared Zod schemas, keyboard shortcuts                                                                            | Hand-rolled equivalents                                                                                                        |
| Search                       | Postgres FTS (`tsvector`) + `pg_trgm`; client-side search over the local replica                                                               | No extra service. Instant search on synced data                                                                                                                                               | Meilisearch/OpenSearch (optional later for huge installs)                                                                      |
| Vectors                      | pgvector (HNSW)                                                                                                                                | Duplicate detection and semantic search in the same DB                                                                                                                                        | Dedicated vector DB                                                                                                            |
| Files                        | Local disk by default, S3-compatible as an option                                                                                              | One less service for small installs                                                                                                                                                           | MinIO bundled (Plane does this; it costs RAM)                                                                                  |
| Email                        | SMTP out; inbound email later                                                                                                                  | Universal                                                                                                                                                                                     | Provider SDKs                                                                                                                  |
| Observability                | OpenTelemetry (traces), Prometheus `/metrics`, pino JSON logs                                                                                  | Vendor-neutral, expected by enterprise ops                                                                                                                                                    | —                                                                                                                              |
| Testing                      | Vitest, Playwright, Testcontainers (Postgres)                                                                                                  | Fast unit tests, real-DB integration tests, end-to-end browser tests                                                                                                                          | Jest                                                                                                                           |
| Desktop (later)              | Electron wrapping the same SPA                                                                                                                 | Same code, offline-capable                                                                                                                                                                    | Tauri                                                                                                                          |

---

## 4. Domain model

### 4.1 Core entities

```mermaid
erDiagram
  WORKSPACE ||--o{ TEAM : has
  WORKSPACE ||--o{ MEMBER : has
  WORKSPACE ||--o{ LABEL : "workspace labels"
  WORKSPACE ||--o{ PROJECT : has
  WORKSPACE ||--o{ INITIATIVE : has
  TEAM ||--o{ TEAM : "sub-team (parent_team_id)"
  TEAM ||--o{ WORKFLOW_STATE : defines
  TEAM ||--o{ CYCLE : runs
  TEAM ||--o{ ISSUE : owns
  TEAM ||--o{ LABEL : "team labels"
  TEAM }o--o{ MEMBER : "team_membership"
  ISSUE ||--o{ ISSUE : "sub-issue (parent_id)"
  ISSUE ||--o{ ISSUE_RELATION : relates
  ISSUE }o--o{ LABEL : tagged
  ISSUE }o--|| WORKFLOW_STATE : "in state"
  ISSUE }o--o| CYCLE : "in cycle"
  ISSUE }o--o| PROJECT : "in project"
  ISSUE }o--o| PROJECT_MILESTONE : "in milestone"
  ISSUE ||--o{ COMMENT : has
  ISSUE ||--o{ ATTACHMENT : has
  ISSUE ||--o{ ISSUE_HISTORY : audit
  PROJECT }o--o{ TEAM : "project_team"
  PROJECT ||--o{ PROJECT_MILESTONE : has
  PROJECT ||--o{ PROJECT_UPDATE : posts
  PROJECT ||--o{ DOCUMENT : has
  TEAM ||--o{ DOCUMENT : has
  INITIATIVE ||--o{ DOCUMENT : has
  ISSUE ||--o{ DOCUMENT : has
  DOCUMENT ||--o{ DOCUMENT : "sub-page"
  INITIATIVE }o--o{ INITIATIVE : "initiative_parent"
  INITIATIVE }o--o{ PROJECT : groups
  MEMBER ||--|| PRINCIPAL : is
  PRINCIPAL ||--o{ AGENT_SESSION : "agent runs"
  ISSUE ||--o{ AGENT_SESSION : "delegated work"
  MEMBER ||--o{ VIEW : saves
  MEMBER ||--o{ NOTIFICATION : receives
```

### 4.2 Key modelling rules

- **Every row carries `workspace_id`.** It is the tenancy partition key in data, the sync log, jobs, the AI ledger and the audit log. Self-hosted instances can host several workspaces too.
- **IDs are client-generated UUIDv7.** The client creates objects offline without a server round-trip. v7 is time-ordered, which keeps B-tree indexes compact.
- **Human identifiers** like `ENG-123` come from `team.key` plus a per-team counter (`team.issue_seq`). The server assigns the number at commit; the client shows `ENG-?` until confirmation. Moving an issue to another team gives it a new identifier, and the old one redirects (`issue_identifier_alias`).
- **Workflow states** belong to a team and have a `type` enum: `triage | backlog | unstarted | started | completed | canceled`, plus `position` and `color`. Reports and automations use `type`, never names.
- **Priority** is `0 none | 1 urgent | 2 high | 3 medium | 4 low`. **Estimates** are per team, with a configurable scale (`none | exponential | fibonacci | linear | tshirt`).
- **Ordering** (backlog rank, board columns) uses fractional indexing strings, so a reorder changes one row.
- **Principals:** `principal` is the supertype of `user`, `agent` and (later) `integration`. `member` binds a principal to a workspace with a role: `owner | admin | member | guest`. Guests see only the teams they're invited to.
- **Assignee vs delegate:** `issue.assignee_id` is always a human (or null). `issue.delegate_id` can point at an agent. Linear's model is the reference: the human stays accountable while the agent works.
- **Soft delete and archive:** `archived_at` and `deleted_at` columns. A trash with 30-day restore; a hard purge job after that.
- **Custom fields (Phase 1):** `custom_field_definition` (scope: workspace or team; type: text, number, select, multi-select, date, user, url) and `issue_custom_value`. Typed JSONB with a GIN index, validated by Zod at write.
- **History:** every mutation writes `issue_history` rows (actor, field, from, to). This powers the activity feed, the audit trail and "agent on behalf of user" attribution.

---

## 5. The sync engine

This is the most important and riskiest part of the system. The target design for the browser side,
compared with Linear's engine, is in [03-sync-engine.md](03-sync-engine.md). [ADR-0002](../adr/0002-custom-sync-engine.md) records the build-vs-adopt decision. We build a server-authoritative, local-first engine in the Linear style, scoped narrowly, and validate it with a spike in week 1.

### 5.1 Principles

1. **The server is the source of truth and defines a total order.** No CRDTs for structured data. Conflicts are resolved per field: last writer wins in server order.
2. **The client is a replica plus a queue.** The UI reads only from the local object graph. Writes apply optimistically and go to the server as transactions.
3. **Access filtering happens before broadcast.** Changes are tagged with sync groups. A connection only receives actions for groups it belongs to.
4. **Everything is replayable.** A client with a cursor can always catch up, or fall back to a fresh bootstrap.

### 5.2 Sync groups

A sync group is the unit of visibility:

| Group       | Contents                                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ws:{id}`   | Workspace-wide objects: members, public teams list, workspace labels, projects, initiatives, views shared with the workspace |
| `team:{id}` | Everything owned by a team: issues, states, cycles, team labels, comments on its issues                                      |
| `user:{id}` | Private objects: personal views, notifications, drafts, preferences                                                          |

A user's groups are `ws:{wid}`, `user:{uid}` and every `team:{tid}` they can access (all public teams for members, invited teams for guests and private teams). When membership changes, the server emits a group-change action. The client then fetches the newly visible data (partial bootstrap) or drops what is no longer visible.

Projects that span teams are tagged with every relevant group. A project's sync groups are `ws:{wid}`, or its teams' groups if every team on the project is private.

### 5.3 Data structures

```sql
-- One row per change visible to clients. Append-only.
CREATE TABLE sync_action (
  workspace_id  uuid        NOT NULL,
  sync_id       bigint      NOT NULL,          -- gapless, monotonic per workspace
  model         text        NOT NULL,          -- 'issue', 'comment', ...
  model_id      uuid        NOT NULL,
  action        char(1)     NOT NULL,          -- I U D A V (insert/update/delete/archive/unarchive), G (group change)
  sync_groups   text[]      NOT NULL,          -- e.g. {'team:...'}
  data          jsonb,                         -- changed fields (U) or full row (I)
  actor_id      uuid,                          -- principal who caused it
  client_tx_id  uuid,                          -- for client reconciliation / idempotency
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, sync_id)
);

-- Serializes sync-id assignment per workspace (row lock = ordering point).
ALTER TABLE workspace ADD COLUMN last_sync_id bigint NOT NULL DEFAULT 0;

-- Exactly-once processing of client transactions.
CREATE TABLE client_transaction (
  workspace_id uuid, client_tx_id uuid, principal_id uuid,
  result jsonb, sync_id bigint, created_at timestamptz,
  PRIMARY KEY (workspace_id, client_tx_id)
);
```

**Why a per-workspace counter instead of a global sequence:** with a global `bigserial`, transaction A can take id 104 and commit _after_ transaction B commits with id 105. A reader that has seen 105 then skips 104 forever. Incrementing `workspace.last_sync_id` inside the write transaction takes a row lock, so commits within a workspace are serialized and ids become visible in order. The cost is write serialization per workspace. That is acceptable because a busy 500-person workspace writes a few changes per second, and each write transaction lasts a few milliseconds. If a workspace ever outgrows this, the escape hatch is a single-writer queue per workspace.

**Retention:** `sync_action` is range-partitioned by month. Actions older than 90 days (configurable) are dropped. A client whose cursor is older than the oldest retained action does a full re-bootstrap. That is cheap, because bootstrap is designed to be fast anyway.

### 5.4 Protocol

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Sync service
  participant DB as Postgres
  participant O as Other clients

  Note over C,S: First load / cursor too old
  C->>S: GET /sync/bootstrap (NDJSON stream)
  S->>DB: snapshot read of all models in user's sync groups
  S-->>C: one line per object ... last line: {lastSyncId, groups, schemaVersion}
  C->>C: write IndexedDB, build object graph

  Note over C,S: Live
  C->>S: WS connect (cursor = lastSyncId)
  S-->>C: missed actions since cursor (filtered by groups)

  Note over C,S: User changes status
  C->>C: apply optimistically, persist tx to IDB queue
  C->>S: POST /sync/mutate [{clientTxId, ops:[...]}]
  S->>DB: BEGIN; authz check; domain rules; write rows;<br/>UPDATE workspace SET last_sync_id+1; INSERT sync_action;<br/>INSERT outbox; COMMIT
  S->>DB: NOTIFY sync_ws, {workspaceId, syncId}
  S-->>C: {clientTxId, syncId, status: ok}
  DB-->>S: notification (every web node)
  S-->>O: delta packet (actions where groups ∩ conn.groups)
  S-->>C: same delta (client drops its tx from queue when syncId observed)
```

**Bootstrap**

- Streams NDJSON from a single snapshot (`REPEATABLE READ`) so the cursor is consistent with the data.
- **Eager models**, needed for instant UI: workspace, teams, members, states, labels, cycles, projects, milestones, views, and open or recently closed issues (the last N days).
- **Lazy models**, fetched on demand through `/sync/batch`: comments, history, attachments metadata, issues archived or closed more than N days ago, and document bodies.
- Target: a 10k-issue workspace bootstraps in under 3 s on a broadband connection. The response is gzip/brotli compressed and cacheable per (user groups, cursor) for repeat cold loads.

**Mutations**

- A transaction is a list of ops: `create | update | delete | archive | unarchive`. An update carries only changed fields.
- Ops created in the same tick are batched into one HTTP request (Linear batches per microtask).
- The server runs each transaction through **the same command layer the REST API uses**: Zod validation → authorization → domain rules (state transitions, team-scoped labels, cycle rules) → write. There is exactly one write path.
- Results are idempotent by `client_tx_id`. A retried transaction returns the original result.

**Conflict handling**

- Field-level last-writer-wins in server order. If two people change the same issue's status at once, the second commit wins and both clients converge.
- The client keeps pending transactions on top of the confirmed state. When a delta arrives, it rebases: it reapplies pending ops over the new confirmed values.
- If the server rejects a transaction (permission revoked, object deleted, validation), the client rolls back that op and shows a toast.
- Rich text (issue descriptions, documents, project updates) is **not** synced through this channel. It uses Yjs (§5.6).

**Schema evolution**

- Every bootstrap carries a `schemaVersion`. If the server's version is newer than the client's model definitions, the client reloads the app. If it is incompatible with the local IndexedDB data, the client re-bootstraps.
- Sync payloads are additive only within a major version. Renames go through expand/contract (§9.3).

### 5.5 Fan-out

- After commit, the writer sends `NOTIFY sync, '{workspaceId}:{syncId}'`.
- Every web node keeps one `LISTEN` connection. On notify, it reads the new actions for that workspace once, then filters them per connection by sync groups. That is an in-memory set intersection.
- **Keepalive:** the server sends a ping every 25 s and the client expects one. This keeps connections alive through proxies with idle timeouts (Cloudflare closes idle WebSockets after about 100 s) and detects dead connections quickly.
- Each connection tracks its own cursor, so a slow consumer never blocks others. If a connection falls too far behind (buffer limit), the server closes it and the client resumes from its cursor.
- **Larger installs and cloud:** swap NOTIFY for Valkey/Redis pub/sub through the same `FanoutBus` interface. Postgres NOTIFY payloads are limited to 8 KB and the channel is single-node in throughput, so the real data is always read from the table.

### 5.6 Rich text and real-time collaboration

- Issue descriptions, documents, project updates and comments in edit use **Tiptap + Yjs**.
- The collab service (Hocuspocus, embedded in the web role) authenticates with the same session, checks access to the parent object, and persists Yjs updates to `ydoc_state` (binary) with periodic snapshots.
- On each debounced save, a worker job derives a **markdown snapshot** into the parent row (`issue.description_md`). Search, the API, AI and email notifications read markdown; only editors touch Yjs.
- Presence (who is viewing or typing) uses Yjs awareness. Issue-level presence ("Sara is viewing") goes over the sync WebSocket as ephemeral, unpersisted messages.

### 5.7 Client architecture

```
packages/sync-client
├── models/          generated from shared Zod schemas (Issue, Team, ...)
├── store            TanStack DB collections + live queries (or MobX graph), indexes (byTeam, byState, byCycle ...)
├── store-idb        IndexedDB persistence (one DB per user+workspace)
├── tx-queue         pending transactions, persisted, retried with backoff
├── connection       WS lifecycle, cursor, reconnect, SSE fallback
└── query            local filters/sorting/grouping powering views (pure functions)
```

- **Views are local queries.** A saved view is a serialized filter AST (`{and:[{field:'state.type', op:'in', value:['started']}, ...]}`). It runs on the client for instant results. The server runs the same AST, compiled to SQL, for the API, notifications and lazily loaded data. The AST and evaluator live in a shared package, so both sides return identical results.
- **Search:** client-side fuzzy search over synced issues; server-side FTS for archived and lazy data, merged in the command palette.
- **Multi-tab:** a `SharedWorker`, or a `BroadcastChannel` leader election as fallback, owns the WebSocket and IndexedDB writes, so multiple tabs don't each open a connection.

---

## 6. API surfaces

| Surface                | Consumers                                            | Protocol                                            | Notes                                                                                                       |
| ---------------------- | ---------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Sync API               | Clyra clients                                        | `/sync/*` NDJSON + WS                               | Internal; versioned with the client                                                                         |
| Public API             | Integrations, scripts, importers                     | REST/JSON, OpenAPI 3.1 at `/api/v1`                 | Generated from the same Zod schemas. Cursor pagination, filter AST, idempotency keys, rate limits per token |
| Webhooks               | External systems                                     | HTTPS POST, HMAC-SHA256 signed                      | From the outbox; retries with exponential backoff; delivery log in the UI                                   |
| MCP server _(Phase 2)_ | AI agents (Claude Code, Cursor, Claude Desktop, ...) | MCP over Streamable HTTP at `/mcp`, 2026-07-28 spec | OAuth 2.1; tools map to command-layer operations (§8.5)                                                     |
| Agent API _(Phase 2)_  | Agent platforms                                      | REST + webhooks                                     | Sessions, activities and delegation lifecycle (§8.4)                                                        |
| OAuth provider         | Third-party apps and agents                          | OAuth 2.1 + PKCE                                    | `actor=user` or `actor=app` tokens with scopes                                                              |

GraphQL is intentionally deferred. REST + OpenAPI is easier to self-document, generate SDKs from and expose through MCP. A GraphQL layer can sit on top of the command layer later without touching the core.

**One command layer.** The sync mutate endpoint, REST, MCP tools, automations, importers and AI agents all call the same `commands/*` functions. Each has signature `(ctx: {principal, workspace, actingFor?}, input) → result`. This guarantees identical validation, permissions, history and sync output whoever makes the change.

---

## 7. Identity, permissions and tenancy

### 7.1 Authentication

- Built on **Better Auth** with our Postgres tables.
- **Community edition:** email + password, magic link, Google/GitHub OAuth, and company SSO through **OIDC and SAML 2.0**, one provider of each per server (ADR-0014; providers per workspace come later). SSO is free, because self-hosters expect to plug into Authentik, Keycloak or Entra.
- **Enterprise (`ee/`):** SCIM 2.0 provisioning, LDAP/group sync (later), enforced SSO, session policies and IP allowlists.
- Sessions are HTTP-only, secure, `SameSite=Lax` cookies for the web app. Personal API keys and OAuth tokens are used for the API, MCP and agents.

### 7.2 Authorization

A single policy engine, `can(principal, action, resource)`, is used by every surface, including the AI retrieval layer.

- **Workspace roles:** owner, admin, member, guest.
- **Team access:** public teams (all members), private teams (invited members), guests (invited teams only).
- **Agents** get a role like a member, plus explicit team grants. When acting on behalf of a user, the effective permission is the **intersection** of the agent's and the user's.
- Enterprise adds custom roles with fine-grained permissions as data (`role_permission`), evaluated by the same engine.

Sync groups (§5.2) are derived from the same policy, so the sync stream and the API can never disagree about visibility.

### 7.3 Tenancy model

| Deployment    | Model                                                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosted   | One instance, one Postgres, usually one workspace (several allowed)                                                                                 |
| Cloud (v1)    | Shared multi-tenant Postgres. Every table carries `workspace_id`, and every query goes through a repository layer that requires a workspace context |
| Cloud (scale) | Shard by `workspace_id` across Postgres clusters. A routing table maps workspace → cluster; the code is unchanged                                   |

Postgres Row-Level Security policies on `workspace_id` are enabled in cloud as **defense in depth**. The application layer is still the primary guard. Data residency (EU/US) becomes a cluster-placement choice.

---

## 8. AI layer (Phase 2, not in the MVP)

> This whole section is Phase 2. It stays in the design so Phase 1 choices don't block it. The Phase 1 hooks it relies on are listed in §1.3.

### 8.1 Principles

1. **AI acts as a principal.** It reads only what the requesting user or agent can read, and writes through the command layer. Every change is attributed ("Claude on behalf of Sara").
2. **Every model call goes through the ledger.** Quota is checked before the call and usage recorded after. There are no side doors.
3. **Provider-agnostic, Claude-first.** The Anthropic API is the default and best-tested path. Other providers sit behind the same interface for BYOK and air-gapped installs.
4. **Legal:** Claude usage is provided only through the Anthropic API under Anthropic's Commercial Terms. It is exposed only as Clyra features, never as a raw model endpoint, and we never use consumer subscriptions. See [ADR-0006](../adr/0006-ai-providers-and-credits.md).

### 8.2 Components

```mermaid
flowchart TB
  F[Feature code<br/>triage, duplicates, drafts, summaries, agent] --> R[AI Router]
  R --> Q{Ledger: quota check}
  Q -- over cap --> X[Reject / degrade gracefully]
  Q -- ok --> P[Provider adapter]
  P --> A1[Anthropic API]
  P --> A2[Bedrock / Vertex]
  P --> A3[OpenAI-compatible / Ollama / vLLM]
  P --> A4[Clyra AI Gateway]
  P --> L[Ledger: record usage]
  F --> CTX[Context builder<br/>permission-filtered retrieval]
  CTX --> V[(pgvector + FTS)]
```

- **Provider adapter interface:** `generate`, `stream`, `toolLoop` and `embed`. Capability flags describe each provider: tool use, prompt caching, batch, long context and embeddings. Features declare what they need. If the configured provider can't do it, the feature is hidden.
- **Model routing by task** (configurable per workspace):

  | Task               | Default tier  | Examples                                                                                                |
  | ------------------ | ------------- | ------------------------------------------------------------------------------------------------------- |
  | Classify / extract | Small (Haiku) | Triage suggestions (team, labels, priority), duplicate confirmation                                     |
  | Draft / summarize  | Mid (Sonnet)  | Issue from rough text, project and cycle updates, comment thread summary, natural-language → filter AST |
  | Plan / act         | Large (Opus)  | Agent tasks: break a project into issues, multi-step workspace actions                                  |

- **Prompt caching:** stable system prompts and workspace context (team names, labels, states) go first as a cached prefix.
- **Batch API:** used for non-interactive work such as weekly digests, embedding backfills and bulk triage of imports.
- **Embeddings:** pluggable embedding provider, configured separately (Anthropic does not offer first-party embeddings; the research flagged this to confirm). Vectors live in `embedding(workspace_id, model, object_type, object_id, vector, content_hash)` with an HNSW index. They are re-embedded only when `content_hash` changes. If no embedding provider is set, duplicate detection falls back to trigram and FTS similarity.

### 8.3 Credits ledger and quotas

```sql
CREATE TABLE ai_usage (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
  principal_id uuid, acting_for_id uuid, agent_session_id uuid,
  feature text NOT NULL, provider text NOT NULL, model text NOT NULL,
  input_tokens int, cached_input_tokens int, cache_write_tokens int, output_tokens int,
  cost_micro_usd bigint NOT NULL, credits int NOT NULL,
  source text NOT NULL,      -- 'included' | 'byok' | 'gateway'
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ai_quota (
  workspace_id uuid, pool text,          -- 'personal' | 'agents' | 'workspace'
  period_start date, credits_limit int, credits_used int,
  hard_cap boolean, PRIMARY KEY (workspace_id, pool, period_start)
);
```

- **Credits** are an internal unit with a price table per model, so price changes don't break plans.
- **Pre-flight:** reserve estimated credits (`UPDATE ... SET credits_used = credits_used + est WHERE credits_used + est <= limit`), then settle the actual amount after the call. An atomic SQL update means no race.
- **Pools:** personal (per seat, per month), agents (shared, **mandatory cap per agent and per automation**), and workspace overage (optional, paid).
- **BYOK** calls are recorded with `source='byok'` and cost estimates for visibility, but don't consume included credits.
- **Kill switches:** a workspace-wide AI toggle, per-feature toggles and per-agent pause. On cloud, a global circuit breaker protects against Anthropic tier spend caps (the research found that hitting a cap pauses all usage until the next month).
- **Usage explorer:** a dashboard over `ai_usage` by feature, user, agent and model.

### 8.4 Agents as teammates

- An agent is a `principal` of kind `agent`, installed as an OAuth app with `actor=app`.
- **Delegation:** assigning or @mentioning an agent on an issue creates an `agent_session`. The issue's `delegate_id` is set to the agent and the human assignee stays.
- `agent_session` states: `pending → active → awaiting_input → completed | failed | canceled`. `agent_activity` rows (thought, action, tool call, response, error) stream into the issue sidebar in real time through sync.
- Clyra notifies the agent platform by webhook. The agent works externally (Claude Code, Cursor, a custom Claude Agent SDK app) and reports back through the Agent API or MCP.
- **Built-in Clyra agent (v1):** a first-party agent that runs on the AI layer inside the worker, with tools from the command layer. It works only inside Clyra (triage, planning, writing updates). Coding work is left to external coding agents.
- **Safety:** issue content is untrusted input. Agent prompts mark it as data. Destructive tools (delete, bulk move, permission changes) need human confirmation. Agents can't change their own permissions or caps.

### 8.5 MCP server

- Streamable HTTP at `/mcp`, following the stateless 2026-07-28 spec revision, with OAuth 2.1 through Clyra's built-in authorization server.
- **Tools:** `search_issues`, `get_issue`, `create_issue`, `update_issue`, `add_comment`, `list_projects`, `get_project`, `list_cycles`, `my_work`, `start_agent_session`, `post_agent_activity`. Each wraps a command.
- Scoped per token to selected teams. Destructive tools use the spec's user-confirmation flow.
- Long operations, such as bulk import, use the Tasks extension.

### 8.6 Clyra AI Gateway (cloud service, later phase)

For self-hosted customers who want "AI included" rather than BYOK:

- A thin hosted service that authenticates with the instance's license key and accepts **feature-scoped requests** (for example `feature=triage, payload=…`), not raw prompts.
- It enforces the plan's credits and forwards the call to Anthropic under Clyra's commercial account.
- It is opt-in, and the data-processing disclosure appears in the admin UI. Air-gapped installs don't use it.

---

## 9. Background work, events and integrations

### 9.1 Outbox

Every command writes an `outbox` row in the same transaction as the data change. The worker relays outbox events to:

- Notifications (inbox + email digests)
- Webhooks
- Integration sync (GitHub, Slack)
- AI triggers (Phase 2: duplicate check on create, triage suggestion on intake)
- Embedding refresh and the search index
- Audit log (enterprise: also streamed to SIEM)

This guarantees side effects happen exactly when the data change commits, with no lost or phantom events.

### 9.2 Jobs

pg-boss queues with named jobs and retries: `notify.*`, `webhook.deliver`, `ai.*`, `embed.*`, `import.*`, `github.*`, `digest.weekly`, `purge.trash`, `sync.partition-maintenance`, `backup.run`. Cron runs inside pg-boss.

### 9.3 Database migrations

- SQL migration files generated by Drizzle and reviewed by hand. They run on boot under a Postgres advisory lock (one runner even with N replicas).
- **Expand → migrate → contract** across releases: never drop or rename in the same release that stops using a column. Any version can upgrade straight to the latest by running all pending migrations in order.
- Long backfills run as jobs, not inside migrations, so boot never hangs and small servers never run out of memory. This fixes Plane's reported failure where its migration container was killed on 4 GB servers.
- CI tests the upgrade path from every released minor version to HEAD on a seeded database.

### 9.4 Integrations (MVP: GitHub)

- A **GitHub App** (installable by self-hosters with their own app credentials, via a guided setup).
- Webhook ingestion → link PRs, branches and commits to issues by identifier (`ENG-123` in branch name, title or body) and magic words (`fixes ENG-123`).
- Status automation: PR opened → "In Progress", merged → "Done". Configurable per team.
- Importers: Linear (API), Jira (CSV first, then API), GitHub Issues. They run as `import.*` jobs with progress shown through sync.

---

## 10. Licensing and editions

See [ADR-0004](../adr/0004-open-core-licensing.md).

```
/apps, /packages   → AGPL-3.0
/ee                → Clyra Enterprise License (source-visible, key required in production)
```

- **One build artifact.** At boot, the `ee` modules register capabilities. Each is active only if the license grants it.
- **License token:** an Ed25519-signed token (PASETO v4.public) with claims `{licensee, instanceId?, plan, seats, features[], aiCredits?, issuedAt, expiresAt}`. The public key ships in the binary, and verification is **fully offline**.
- **Seat policy:** soft. Admins are warned at 100% and the instance stays fully functional up to 110%, with the overage trued up at renewal.
- **Expiry:** only paid capabilities switch off, after a 14-day grace period. Data and community features are never locked.
- **Optional heartbeat:** daily usage ping for automatic renewals. It can be turned off; air-gapped customers export a signed usage report instead.
- **Capability checks** sit at the command layer (`requireCapability('saml')`). The UI reads `/api/v1/instance/capabilities` to show upgrade prompts.

---

## 11. Deployment and operations

### 11.1 Packaging

- **Image:** `ghcr.io/clyra/clyra:<version>`, multi-arch (amd64, arm64), distroless or Alpine-based Node runtime, non-root, about 200 MB.
- **Compose (default):** `frontend` (Caddy) + `backend` (role `all`) + `postgres:17` with pgvector. TLS comes from a proxy in front. One `.env` holds `CLYRA_URL`, `CLYRA_SECRET_KEY` and `DATABASE_URL`.
- **Installer:** `curl -fsSL https://get.clyra.dev | sh` writes the compose file and generates secrets. It's optional; the plain compose file is documented.
- **Helm chart (v1):** separate `web` and `worker` deployments, HPA, external Postgres, optional Redis/S3, PodDisruptionBudgets.
- **One-click:** Coolify, Railway and DigitalOcean templates once stable.
- **Air-gapped (Enterprise, later):** an offline bundle of the image tarball, Helm chart, signed checksums and the license file.

### 11.2 Configuration

- Environment variables, validated by Zod at boot with clear error messages.
- Secrets (BYOK API keys, OAuth client secrets, GitHub App keys) are encrypted at rest in Postgres with AES-256-GCM, using a key derived from `CLYRA_SECRET_KEY` (rotatable).

### 11.3 Operations

| Need        | Design                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Health      | `/healthz` (liveness), `/readyz` (DB reachable, migrations done)                                                                              |
| Metrics     | Prometheus `/metrics`: HTTP, WS connections, sync lag, mutate latency, job queue depth, AI spend                                              |
| Traces      | OpenTelemetry OTLP exporter, off by default                                                                                                   |
| Logs        | Structured JSON (pino) with request ID, workspace ID and principal ID                                                                         |
| Backup      | Built-in `clyra backup` (pg_dump + files tarball, optional S3 upload, scheduled job) and `clyra restore`. Docs for PITR with managed Postgres |
| Telemetry   | Anonymous, documented and opt-out. Disabled automatically when no license heartbeat is allowed                                                |
| Upgrades    | Pull image → restart. Migrations run automatically, with no skipped versions. A changelog and upgrade notes appear in the admin panel         |
| Admin panel | Instance settings, license, SMTP, auth providers, AI providers and caps, storage, backups, system health                                      |

### 11.4 Sizing (targets to validate)

| Install | Users     | Resources                                                              |
| ------- | --------- | ---------------------------------------------------------------------- |
| Small   | ≤ 50      | 2 vCPU, 2 GB RAM, 1 node `all`                                         |
| Medium  | ≤ 500     | 4 vCPU / 8 GB, or 2× `web` + 1× `worker`, managed Postgres             |
| Large   | 500–5,000 | Helm, N× `web`, M× `worker`, Redis fan-out, Postgres with read replica |

---

## 12. Security

- **Threat model:** multi-tenant data leakage (cloud), privilege escalation via API, prompt injection through issue content, webhook SSRF, supply-chain attacks.
- **Controls:**
  - A required workspace context in repositories, plus RLS in cloud.
  - One policy engine for every surface.
  - CSRF protection and strict CSP. Attachments are served with `Content-Disposition` from a separate origin or with sandbox headers.
  - Rate limiting per IP, token and workspace.
  - SSRF-safe outbound HTTP for webhooks (block private ranges unless an admin allows them).
  - Dependency pinning, SBOM and signed images (cosign).
- **Audit log:** auth events, permission changes, exports, API token use and AI agent actions. Basic in Community, export and streaming in Enterprise.
- **Privacy:** AI calls send only the minimum context needed. The admin UI shows which provider receives data. Zero data retention with Anthropic is to be arranged for cloud. GDPR export and delete per user and workspace.
- **Compliance path:** SOC 2 Type I readiness when the first enterprise deals appear (cloud). Self-hosted reduces the burden for customers, a common selling point.

---

## 13. Repository layout

```
clyra/
├── apps/
│   ├── web/              React SPA (Vite)
│   ├── server/           Node entry: roles all | web | worker, wiring of modules
│   └── docs/             Public docs site (later)
├── packages/
│   ├── domain/           Zod schemas, entity types, filter AST + evaluator (shared client/server)
│   ├── db/               Drizzle schema, migrations, repositories
│   ├── commands/         The single write path: create/update issue, etc.
│   ├── policy/           Authorization engine + sync-group derivation
│   ├── sync-server/      bootstrap, mutate, WS fan-out
│   ├── sync-client/      object graph, IDB store, tx queue, connection
│   ├── collab/           Yjs/Hocuspocus integration
│   ├── api/              REST routes + OpenAPI
│   ├── mcp/              MCP server (Phase 2)
│   ├── ai/               provider adapters, router, ledger, context builder (Phase 2)
│   ├── jobs/             pg-boss setup, outbox relay, job handlers
│   ├── integrations/     github, slack, importers
│   ├── auth/             Better Auth config, OAuth provider
│   ├── ui/               design system components
│   └── config/           env schema, logger, telemetry
├── ee/                   Enterprise modules (SCIM, audit export, custom roles, license verification)
├── deploy/
│   ├── docker/           Dockerfile, compose.yaml, install.sh
│   └── helm/
└── docs/                 research, design, adr
```

---

## 14. Quality and testing

- **Unit:** domain rules, filter evaluator (client and SQL compile must agree, checked by property tests with fast-check), and ledger math.
- **Integration:** commands and sync against real Postgres (Testcontainers). Tests for concurrent mutations, idempotent retries, permission changes mid-stream and cursor-too-old recovery.
- **Sync correctness harness:** simulate N clients making random concurrent edits with random disconnects, then assert every client converges to the server state. This is the most valuable test in the codebase.
- **End-to-end:** Playwright for key flows (sign up, create issue, keyboard nav, offline edit and reconnect).
- **Upgrade tests:** migrate from every released version to HEAD in CI.
- **Performance budgets in CI:** bootstrap time for a 10k-issue fixture, mutate p95, initial JS bundle under 300 KB gzipped for the app shell.

---

## 15. Risks and mitigations

| Risk                                                   | Impact                         | Mitigation                                                                                                                                                                          |
| ------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Custom sync engine takes longer than planned           | Delays everything              | Week-1 spike with exit criteria. Zero 1.x is the documented fallback ([ADR-0002](../adr/0002-custom-sync-engine.md)). Keep sync behind the `sync-client` / `sync-server` interfaces |
| Per-workspace write serialization becomes a bottleneck | Slow writes on huge workspaces | Measure in load tests; single-writer queue as an escape hatch; far beyond MVP scale                                                                                                 |
| Bootstrap too large for big workspaces                 | Slow first load                | Eager/lazy split, closed-issue window, compression, cached bootstrap chunks                                                                                                         |
| AI costs exceed plan revenue                           | Negative margin                | Ledger and caps from day one, model routing, caching, batch                                                                                                                         |
| Anthropic tier spend caps pause cloud AI               | Outage of AI features          | Monitor spend vs tier, upgrade tiers early, circuit breaker, Bedrock/Vertex as secondary route                                                                                      |
| Prompt injection via issue content                     | Unwanted agent actions         | Content marked untrusted, confirmation for destructive tools, permission intersection, audit                                                                                        |
| AGPL scares some buyers                                | Lost enterprise deals          | Commercial license / AGPL exception in Enterprise                                                                                                                                   |
| Scope creep toward Linear's 2026 agent features        | Never ship                     | MVP list in the plan is the contract; agents after the core is excellent                                                                                                            |

---

## 16. Open questions for the founder

1. **Product name and domain:** confirm "Clyra" and secure the domain and GitHub org before public commits.
2. **CLA vs DCO:** pick a CLA tool (CLA Assistant) before the first outside contribution.
3. **Embeddings provider default** for cloud: Voyage AI, OpenAI or a self-hosted model. Confirm Anthropic's current embeddings offering.
4. **Cloud region at launch:** EU or US first (EU aligns with the sovereignty buyer).
5. **Design partners:** about 10 teams to validate MVP scope and pricing before the paid launch.
6. **Desktop app timing:** Electron in v1 or later.

---

## 17. What comes next

The next document is the **implementation plan** (`docs/plan/01-implementation-plan.md`). It turns this design into milestones:

**Phase 1 (MVP: solid core, no AI)**

- **M0** — repo, CI, design system basics, sync spike (decide [ADR-0002](../adr/0002-custom-sync-engine.md))
- **M1** — auth, workspaces, teams, workflows, issues with sync and offline
- **M2** — projects, milestones, cycles, triage, comments and rich text, custom fields, templates, inbox and notifications
- **M3** — views and filters, command palette and full keyboard navigation, search
- **M4** — REST API and webhooks, GitHub integration, importers
- **M5** — Docker Compose install, backups, upgrade tests, admin panel, then the design-partner beta

**Phase 2 (AI + agents)** — AI layer and ledger, BYOK, duplicate detection, triage suggestions, drafts and summaries, MCP server, agents.

**Phase 3 (paid launch + enterprise)** — license keys, cloud, dashboards, SAML/SCIM, Helm.

Each milestone will have exit criteria tied to the goals in §1.1.

---

## Appendix A: Clyra's stack compared with Linear's

Linear's stack comes from its careers pages, job listings, a Google Cloud case study, its engineering blog and a community reverse-engineering project (sources below). Clyra keeps Linear's proven core and drops what Linear only needs at its scale or as a cloud-only company.

| Layer                  | Linear                                                                                | Clyra                                               | Reason for any difference                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Language               | TypeScript end to end                                                                 | TypeScript end to end                               | —                                                                                             |
| Frontend               | React, MobX, styled-components                                                        | TanStack Start (SPA), TanStack DB or MobX, Tailwind | Founder's choice of the TanStack ecosystem; client store decided in the M0 spike              |
| Desktop                | Electron wrapping the web app                                                         | Electron later, same approach                       | —                                                                                             |
| Sync                   | Custom local-first engine: IndexedDB, ordered sync IDs, WebSocket deltas, sync groups | Same model (§5)                                     | —                                                                                             |
| Public API             | GraphQL                                                                               | REST + OpenAPI                                      | Easier to document, generate SDKs from and expose via MCP. Speed comes from sync, not the API |
| Backend                | Node.js services on Kubernetes (GCP)                                                  | Node.js modular monolith, one image with roles      | Self-hosters need a small footprint. Roles scale like separate services                       |
| Database               | Postgres (Cloud SQL), pgvector                                                        | Postgres, pgvector                                  | —                                                                                             |
| Event bus / cache      | Redis (Memorystore)                                                                   | Postgres LISTEN/NOTIFY; Redis optional              | One less required service                                                                     |
| Sync log at huge scale | turbopuffer index fed from Postgres (2026)                                            | Postgres                                            | Linear has ~1M sync actions/day in its largest workspaces; not needed at our scale            |
| Bootstrap cache        | Apparently MongoDB (reverse-engineered, may be outdated)                              | Compressed, cacheable NDJSON                        | Not needed at our scale                                                                       |
| Rust                   | Small, contained part of production                                                   | Allowed for measured hot spots only                 | Same philosophy                                                                               |
| Edge                   | CDN                                                                                   | Cloudflare (cloud edition only)                     | —                                                                                             |

Sources: [Linear careers](https://linear.app/careers/12f8f208-0b9c-4569-bb3d-41c8a197029e) · [Built In job listing](https://www.builtinboston.com/job/senior-staff-product-engineer/4456683) · [performance.dev](https://performance.dev/how-linear-feels-instant) · [Google Cloud case study](https://cloud.google.com/blog/products/databases/product-workflow-tool-linear-uses-google-cloud-databases) · [Scaling the Linear Sync Engine](https://linear.app/blog/scaling-the-linear-sync-engine) · [Rebuilding the delta sync read path](https://linear.app/blog/rebuilding-delta-sync-read-path) · [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)
