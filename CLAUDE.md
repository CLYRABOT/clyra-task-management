# Clyra

A self-hostable issue tracker for software teams, a Linear alternative. AGPL core, with a commercial `ee/` folder.
The product phase is **Phase 1: core tracker, no AI**. AI, agents and MCP are Phase 2 (ADR-0006); don't add them early.

Read before larger changes: `docs/design/01-system-design.md` (architecture), `docs/plan/01-implementation-plan.md`
(milestones and checkboxes), `docs/adr/` (decisions). Update the plan checkboxes when you finish a plan item.

## Commands

```sh
pnpm dev            # API on :3000 (node --watch) + Rust on :3001 (cargo run) + web on :5183 (Vite proxy)
pnpm db:up          # Postgres + Valkey (Redis) + Mailpit in Docker (use `sg docker -c "…"` if docker needs the group)
pnpm docker:up      # The whole app in Docker: frontend (Caddy, :5183) + backend + the db:up services. Not with pnpm dev
pnpm lint           # Biome (format + lint). `pnpm format` to fix formatting
pnpm typecheck      # tsc in every package (turbo)
pnpm test           # Vitest in every package; DB tests run when DATABASE_URL is set
pnpm test:unit      # Same, with DATABASE_URL/REDIS_URL removed: unit tests only (what pre-push runs)
pnpm deps:check     # dependency-cruiser module boundaries
pnpm build          # web SPA build (prerenders the shell)
pnpm e2e            # Playwright against the running stack (reuses `pnpm dev`)
pnpm db:generate    # drizzle-kit migration from schema changes, then review the SQL
pnpm db:studio      # Drizzle Studio: browse and edit the dev database in the browser
pnpm db:reset       # wipe the local dev DB + uploads and re-migrate (asks first; refuses non-local hosts)
```

Git hooks (husky, installed by `pnpm install`): pre-commit formats and lints staged files with Biome;
pre-push runs `pnpm typecheck` and `pnpm test:unit`. Web tests use Vitest + jsdom + Testing Library
(`apps/web/vitest.config.ts`), in the feature's `__tests__/` folder (see Testing).

Done means all of the following pass: `pnpm lint && pnpm typecheck && pnpm test && pnpm deps:check && pnpm build`.
UI changes also need `pnpm e2e` and a look at the result (the `ui-verifier` agent or the `verify-ui` skill).

## Layout

```
apps/server     Hono HTTP server: health, /api/auth (Better Auth), /api/v1 REST, /sync WS, serves the SPA
apps/web        TanStack Start (SPA mode) + Router/Query/Form/Store/DB. See apps/web/CLAUDE.md
packages/domain Pure TS: Zod schemas and rules shared by browser and server. No server deps
packages/db     Drizzle schema, migrations (packages/db/drizzle), client, advisory-locked migrator
packages/commands  The command layer. EVERY write goes through here
packages/api    Hono routes for /api/v1. Thin: parse → command → JSON
packages/auth   Better Auth configuration
packages/config Env (Zod) + pino logger. Server only
packages/sync   Sync service: NDJSON bootstrap, /sync/batch, /sync/mutate (exactly-once), WebSocket hub + presence
packages/sync-client  Browser sync engine: TanStack DB collections, outbox, replica, multi-tab leader
packages/richtext  Tiptap schema + markdown/Yjs converters, shared by the web editor and the server
packages/collab Collab service: Hocuspocus at /collab (web role), loads/saves rich_doc via commands
packages/jobs   Background jobs: pg-boss runner, outbox relay, cron (maintenance.prune). Server only
packages/cache  Cache interface: Redis/Valkey (REDIS_URL) or in-memory fallback (ADR-0009). Server only
packages/email  Mailer (SMTP via nodemailer, log fallback) + email templates. Server only
packages/ui     Design system: shadcn/ui + Tailwind v4 + Radix. See packages/ui/README.md
ee/             Commercial code. Core must never import it
server/         The Rust backend replacing the Node server route by route (ADR-0017, plan 09). See server/README.md.
                Routes that moved go to Rust first and to Node while Rust is down (Vite: apps/web/dev/rust-first.ts)
spikes/         Throwaway experiments (sync spike results in spikes/sync/RESULTS.md)
```

## Rules that matter

- **Single write path.** Mutations live in `packages/commands`. Each one validates with a `@clyra/domain` schema,
  checks membership/role, runs in one transaction, and calls `appendSyncActions` with the right sync groups
  (`ws:`, `team:`, `user:`). Throw `CommandError(code, message, field)`; the API maps codes to 400/403/404/409.
  Don't write to the DB from routes, auth hooks or scripts, except the principal row Better Auth creates.
- **Side effects go through the outbox.** A command `emit`s domain events in its transaction; the worker relays
  them to pg-boss jobs in `packages/jobs`. Commands never send email or call external services themselves.
  Job handlers must be idempotent (retries). Roles: `CLYRA_ROLE=all|web|worker` (jobs run in `all` and `worker`).
- **Sync is server-authoritative.** Per-workspace gapless `sync_id`, which gets its order from
  `UPDATE workspace SET last_sync_id = last_sync_id + n`. Field-level LWW; Yjs only for rich text.
- **Validation is shared.** The web forms and the commands use the same Zod schemas from `@clyra/domain`.
- **Boundaries are enforced** by `.dependency-cruiser.cjs`: no cycles; packages never import apps; domain stays pure;
  web never imports server packages; core never imports `ee/`; plus the web feature rules in apps/web/CLAUDE.md.
- **Schema changes**: edit `packages/db/src/schema`, run `pnpm db:generate`, read the SQL. Use expand → migrate →
  contract for anything destructive. IDs are UUIDv7 (`newId()`); columns are snake_case.
- **Dependencies** must be free and AGPL-compatible. No paid packages (e.g. no Tiptap Pro). Prefer the TanStack
  family on the frontend.

## Code conventions

- Node 26 runs TypeScript directly (type stripping). Use relative imports **with `.ts`/`.tsx` extensions**.
  `erasableSyntaxOnly` is on, so no enums, namespaces or constructor parameter properties.
- ESM only. Strict TS. Biome style: 2 spaces, width 100, double quotes.
- Comments explain _why_, not _what_. No commented-out code.
- Don't edit generated files: `apps/web/src/routeTree.gen.ts`, `packages/db/drizzle/meta/*`.

## Package layout

Every package under `packages/` (except `ui`, which keeps the shadcn layout) is split into module folders:

```
packages/<pkg>/src/
  index.ts              The package's public API: re-exports only
  <module>/             One folder per module (engine, replica, hub, mutate…)
    index.ts            The module's public API: re-exports only
    <module>.ts         The implementation; split into more files when it grows
    types.ts errors.ts  Module-local types and error classes, when there are enough to move out
    __tests__/          unit/ and integration/ test folders (see Testing)
  types/                Types used by several modules (only if needed)
  shared/               Small helpers used by several modules (only if needed)
```

- Outside a module, import it only through its `index.ts`; `types/` and `shared/` are open to all.
  dependency-cruiser enforces this (`package-module-public-api`).
- Tests import the module through `../../index.ts` from `__tests__/unit/` or `__tests__/integration/`
  (or `../../<module>.ts` for internals under test). Helpers shared by both, such as a contract that
  runs against each backend, sit directly in `__tests__/` and are not test files.
- `shared/` must not import module folders, only `types/` and other `shared/` files.
- Every package follows this layout. A move between folders must keep the package `index.ts` exports
  identical. In `commands`, `shared/` holds the command plumbing (context, errors, validate, models,
  sync, access, policy, outbox, auto-subscribe, issue-history) that every module builds on.

## Testing

Tests are written as **business cases**: each one states a product rule (who can do what, what must
happen, what must be refused) and checks it through the module's public API. They are not written to
cover functions or branches. Follow the `write-tests` skill whenever you add, move or change a test.

- Every module has `__tests__/unit/` and `__tests__/integration/`. In packages the module is
  `packages/<pkg>/src/<module>/`; in apps/web it is `features/<feature>/` or `shared/<folder>/`.
- **Unit:** one module's rules alone, with no database, network or real timers. Runs everywhere.
- **Integration:** across a real boundary (a command against Postgres, an API route, sync, a job with
  the outbox, a page with its stores). Skips without its service (`describe.skipIf(!process.env.DATABASE_URL)`).
- `describe` names the capability; `it` states the rule as a sentence ("refuses guests outside the team").
  Files are named after the capability, not the source file.
- A bug fix comes with a test that fails without the fix.
- Some older tests still check functions rather than business rules, or carry a source file's name.
  Rewrite one as business cases when you change it; don't rewrite unrelated ones in the same change.
- Multi-page browser flows are Playwright specs in `/e2e`.

## Git

- Branches `feat/… fix/… chore/… docs/…`; Conventional Commits (`feat(web): …`).
- Commit and push only when asked. Never commit `.env`.
- Commit messages, PRs, code and docs carry no AI or assistant attribution: no `Co-authored-by` trailers for
  assistants and no "generated with" footers.

## Environment notes

- The user often keeps `pnpm dev` running. Don't kill it; it reloads on change, so test against it.
- Local `.env` holds `DATABASE_URL`, `CLYRA_SECRET_KEY`, and optionally `GOOGLE_CLIENT_ID/SECRET`. Never print it.
- Redis (Valkey) is optional and only a cache: Postgres is the source of truth, so anything stored in it must be
  safe to lose and every use must fall back when it's down. Redis tests run with `REDIS_URL=redis://localhost:6379`.
- Dev email goes to Mailpit (`pnpm db:up`): UI at http://localhost:8025. e2e tests read emails via its API.
- Auth rate limiting is off in development (`CLYRA_AUTH_RATE_LIMIT` overrides); keep it on in production.
- DB integration tests need `DATABASE_URL` in the shell: `DATABASE_URL=postgres://clyra:clyra@localhost:5432/clyra pnpm test`.
