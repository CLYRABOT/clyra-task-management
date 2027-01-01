# Rust backend: plan

**Status:** In progress (ADR-0017 accepted 2027-01-01)
**Date:** 2027-01-01
**Based on:** [ADR-0017](../adr/0017-rust-backend.md) (Proposed) and [design 05](../design/05-rust-backend.md).

The goal: every server process in Rust, Node gone from the runtime, the same product rules and wire
formats, and better numbers than today. The browser stays TypeScript and keeps following
[plan 08](08-core-engines.md).

**How we move.** Route by route. Both servers run against one database behind one entry point
(Caddy routes by path), and each endpoint family moves to Rust only when its parity tests pass. Node
is deleted at the end. Per-workspace sync ids keep ordering correct whichever server writes. Only one
server runs jobs and the outbox relay at a time.

**Rules for every step**

- A module isn't ported until its business-case tests are ported (same sentences) and pass.
- The black-box parity suite passes against the Rust server for every route that moved.
- `cargo fmt`, `cargo clippy -D warnings`, `cargo nextest`, `cargo deny` (licences) and
  `sqlx prepare --check` pass, alongside the existing web checks.
- No new features are built on the Node side of a family once its port has started.

IDs: `R0`, `R1`… Plan 08 items that move here are named.

---

## R0: decide, spike, measure (go/no-go)

- [ ] **R0.1 Baselines.** Measure today's Node server on the targets in design 05 §6 (memory idle and at
      1,000 sockets, mutate p99, 20,000-issue bootstrap, fan-out, image size, cold start). A load script
      in `server/bench/` that runs against either server.
- [ ] **R0.2 Auth compatibility spike.** In Rust: verify a Better Auth session cookie, a scrypt password
      hash and a stored passkey assertion against the dev database.
- [ ] **R0.3 Rich text spike.** Generate the fixture corpus from `@clyra/richtext` (JSON, Yjs update bytes,
      markdown for every node and mark), and make JSON ↔ Yjs and JSON → markdown pass in Rust.
- [ ] **R0.4 Collab spike.** A Rust server speaking the Hocuspocus protocol on yrs; edit a document from
      the current web client with two tabs.
- [ ] **R0.5 SAML spike.** One sign-in through a test IdP with samael.
- [ ] **R0.6 Bootstrap spike.** Stream a 20,000-issue bootstrap with sqlx; compare with R0.1.
- [ ] **R0.7 Job queue choice.** apalis's Postgres backend or our own thin queue, judged on retries,
      expiry, singleton keys and cron.
- [x] **R0.8 Decision.** ADR-0017 accepted by the owner on 2027-01-01 without waiting for the
      spikes; R0.1–R0.7 now run alongside R1–R2 as risk checks, and their results go in design 05 §7.

## R1: foundations

- [ ] **R1.1 Workspace.** `server/` Cargo workspace with the crates of design 05 §3, the module
      layout rules, and workspace lints. CI jobs for fmt, clippy, nextest, deny, sqlx.
      **So far:** the workspace, lints (clippy pedantic), `deny.toml`, and a CI job (fmt, clippy
      `-D warnings`, tests, cargo-deny). The other crates are added as their step starts; nextest and
      `sqlx prepare` come with the first compile-checked queries.
- [x] **R1.2 Config and logging.** `clyra-config`: the same environment variables as today, validated at
      start; JSON logs with tracing; request ids. **Done:** every variable and rule of
      `packages/config`, with its business cases ported (22 tests); `RUST_LOG` refines the level.
- [x] **R1.3 Database.** `clyra-db`: pool and advisory-locked migrator. It adopts the 58 Drizzle
      migrations (records them as applied) and owns new ones; `pnpm db:generate` is retired in R10.
      **Done:** the pool (lazy, so the process starts before Postgres); the migrations built into the
      binary from the journal; `clyra migrate` applies them exactly as Drizzle does (same table, hash,
      lock, one transaction, pending by journal time, never by hash), so either server can migrate.
      A parity case migrates one fresh database with Node and one with Rust and compares columns,
      indexes and records. Node still migrates at start; Rust does from the cut-over of R4.
      `/readyz` waits for every migration.
- [x] **R1.4 Test kit.** `clyra-testing`: a Postgres database per test run, a transaction or schema per
      test, and `a_world()` / `outcome()` like the TypeScript kit.
      **Done:** a database per test instead of a transaction or schema: `FreshDatabase::migrated()`
      clones a template migrated once per set of migrations (`clyra_test_tpl_<count>_<hash>`, made
      under an advisory lock, older ones dropped), so a test costs a copy, not 58 migrations.
      `a_world()` gives an owner, people in roles, suspension, sign-in restrictions, teams (private,
      sub-teams, settings, retired, deleted), issues, the sync log and the outbox. Workspaces and
      teams are made by the real commands (R3.2); people joining and issues are still written
      directly until invitations and issues are ported. `outcome()` names the refusal code.
- [ ] **R1.5 Domain and codegen.** `clyra-domain` with the types and validation; ts-rs and schemars
      output into `packages/domain/src/generated/`; a fixture format both test suites run. Port the
      323 domain tests. **So far:** `clyra-domain` with the rules the sync reads need (roles, workspace
      sign-in restrictions, document access, the sync protocol constants), the workspace and team
      input rules with Zod's exact messages (URLs, names, keys, colors, time zones from a bundled
      tz database, usernames, email addresses, people's names, enum values, list sizes, UUIDs), the
      stored feature switches, security settings and appearance settings, pinned links, whose
      cycle schedule a team follows and its local date, the team tree rules (whose statuses a
      sub-team uses, its access setting), team creation, and the statuses and labels a team's
      issues take (kinds, names, places in the order), their business cases ported (109 tests), and a check that the shared constants and lists (audit types, reserved
      URLs…) still match the TypeScript source.
- [ ] **R1.6 Server skeleton.** `clyra-server` with roles, health, graceful shutdown and the static SPA.
      Caddy routes by path, so each family can move on its own. **So far:** roles, `/healthz`,
      `/readyz` (same JSON as Node), Hono's security headers, request ids, graceful shutdown on
      Ctrl+C or SIGTERM. The SPA and Caddy routes come with the first family that moves.
- [ ] **R1.7 Sessions, read only.** Every Rust route can read the current session and API key from
      the existing tables and cookie (from R0.2). Sign-in itself stays on Node until R8.
      **So far:** `clyra-auth` reads Better Auth's session cookie (both names, the HMAC checked in
      constant time against a cookie Node signed) and the session row, so expired and revoked
      sessions are signed out. API keys come with the first route that accepts them (R3).
- [x] **R1.8 Parity suite.** Black-box HTTP and WebSocket cases in `server/parity/`, run against
      either server.
      **Done:** 32 cases (health and security headers, bootstrap, batches, live sync: refusals,
      reload, 4003, deltas, catch-up, private teams, presence, revocation with 4401). They set up
      data with the Node commands and sign in with a signed session cookie, and
      `scripts/run.ts` starts both servers on one database and runs every case against each
      (in CI's Rust job). Writing them found Node answering a malformed id with 500; it is a 400
      now, as in Rust. A broken Rust error message fails the suite.

## R2: sync reads

- [x] **R2.1 Bootstrap and batch.** `/sync/bootstrap` (streaming, one snapshot) and `/sync/batch` in
      `clyra-sync`. Cut over.
      **So far:** both routes, with Node's requests, answers and refusals (401, 403 sign-in method,
      404 outsider). Postgres builds each line's JSON and the body streams in 64 KB chunks from one
      repeatable-read snapshot; a failure mid-stream cuts the body before its meta line, which the
      client discards. A malformed id is a 400 (Node answered 500, fixed to match). A parity case builds a workspace
      with the Node commands (`packages/sync/scripts/bootstrap-fixture.ts`) and checks that five
      bootstraps (owner, member, guest, two partial) and twelve batches equal Node's row for row.
      **Cut over in development:** `pnpm dev` starts Rust on :3001 from the same `.env`
      (`clyra --env-file-if-exists`), and the Vite dev server (`apps/web/dev/rust-first.ts`) sends
      both routes to it first and to Node while it is down, so a broken Rust build degrades to
      today's behaviour. **In Docker:** a `rust` service (Dockerfile target `rust`, 123 MB), and
      Caddy sends the moved routes to it first and to `backend` while it fails its `/readyz`. CI
      builds the image (`rust-image` job) and publishes it to GHCR for main; the deploy pulls it by
      commit and compiles Rust on the server only when the pull fails.
- [x] **R2.2 Hub.** `/sync/ws`: `LISTEN` on the same channels, per-workspace broadcast, group
      filtering, backpressure with `rebootstrap`, presence, session revocation (close 4401),
      invitations. Cut over; Node's `mutate` keeps writing, and its `NOTIFY` wakes the Rust hub.
      **So far:** the hub in `clyra-sync` with Node's messages, close codes (4000 rebootstrap,
      4001 schema, 4003 access lost, 4008 too far behind, 4401 revoked) and checks (origin, sign-in,
      parameters). Each socket is a task with a bounded inbox; one that falls 256 deliveries behind
      is closed and resumes from its cursor. Presence uses the Node payloads, so Rust and Node
      nodes see each other's users. Shutdown closes sockets with 1001. 15 business cases run a real
      server and socket against the log as Node writes it. **Cut over in development:** the Vite
      plugin hands `/sync/ws` upgrades to Rust, or to Node while Rust isn't listening. Docker and Caddy
      as R2.1's.

## R3: commands, module by module

Each item ports the module, its business-case tests and the REST routes of that family, then cuts
those routes over. Order follows dependencies:

- [x] **R3.1 Shared plumbing:** context, errors, validation, policy, access, sync actions, outbox,
      auto-subscribe, issue history, audit.
      **Done:** `clyra-commands` with: `CommandError` and its
      codes, `CommandContext`/`Who` (sessions, jobs, API keys), `active_role`/`require_role`,
      the whole policy (`load_actor`, `can`, `authorize`, sync groups), `append_sync_actions`,
      `emit` with every Node event, `auto_subscribe`, issue history, `audit`, capabilities
      (passed in, not global), and the model registry moved down from `clyra-sync`, which now
      reads through the same policy. 61 business cases, including the team-permission matrix; two
      rules broken on purpose fail them. Input validation comes with each command's inputs (from
      R3.2): the rules live in `clyra-domain` and give the first message, and field, Zod would,
      checked field by field in the schema's order. Generating them from the Zod schemas stays
      with R1.5.
- [ ] **R3.2 Workspace, profile, teams, team hierarchy, states, labels.**
  - [x] Workspaces: checking a URL (with a free numbered suggestion) and creating one.
  - [x] Teams: creating one (default workflow, private as invite-only, copying a team's setup,
        sub-teams with the tree lock, depth cap and parent membership), changing its settings and
        key (old keys kept and reserved), joining, adding, leaving (down the sub-teams), and team
        roles with the last-owner rule. 72 business cases from the Node suites; three rules
        broken on purpose fail them. Not ported from those suites: the audit list, and
        identifiers after a key change, which need issues (R3.3).
  - [x] Invitations: inviting by address or `@username` (links valid a week, only their hash
        stored, refreshed rather than repeated, members skipped), the token preview, pending
        invitations with whether they can be answered in the app, accepting (public and named
        teams, the teams above a named sub-team, the address verified only by an emailed link),
        declining, the admins' list, revoking, and searching the server for people without
        their addresses. 45 business cases; three rules broken on purpose fail them.
  - [x] Members: changing roles (only owners make owners), suspending and letting back in,
        leaving, the last active owner, and the admins' member list. 19 business cases.
  - [x] Security and feature settings: which sign-in methods a workspace allows (kept once each,
        in order), the admins' exemption, refusing an admin settings that would sign them out,
        every open connection re-checking its access after a change, the feature switches (a
        switch other settings own is kept), and the audit entries with what changed. 24 cases.
  - [x] Profile: name and picture (the onboarding step), time zone, appearance settings (each
        stored setting falls back on its own) and usernames, each change sent to every workspace
        the person is in. 19 cases. Three rules broken on purpose fail these suites.
  - [x] Team delete and restore: the key typed to confirm, the last team kept, sub-teams first,
        restore by admins or the team's owners within 30 days, the prune (with delete actions
        for the favorites and notifications it removes), and the admins' team list with deleted
        teams. 22 cases.
  - [x] Visibility: private (outsiders unassigned with history, unsubscribed and regrouped, the
        one closing it made an owner, invite-only) and public again, with the sub-team rules.
        15 cases; the Node cases that need issue and project commands (assigning in a private
        team, shared projects) wait for R3.3 and R5. Three rules broken on purpose fail these
        suites.
  - [x] Retire and bring back: a retired team's settings freeze, it can't be retired twice and
        can still be deleted; not with live sub-teams. 14 cases. Canceling open issues while
        retiring runs each through the issue update command, so until R3.3 Rust refuses a team
        that has open issues to cancel (Node does it).
  - [x] Convert to sub-team: the dry run (blockers, members missing from the parent, suggested
        statuses, labels clashing by name, open cycles and the parent cycle they join) and the
        conversion (members added down the chain, statuses remapped, labels merged or renamed,
        cycles folded into the parent's: the running one closed today, upcoming ones dropped).
        19 cases. The cycle pieces it needs (the open cycle, folding) start `clyra-commands`'
        cycles module, which R3.5 completes.
  - [x] Pinned resources: links (https added, only http(s)), the team's own issues and projects,
        in order, once each, up to 50, synced to the team; unpinning. 13 cases. Four rules
        broken on purpose fail these suites.
  - [x] Moving a team's issues: starting the move (not to the same team, not an empty team, one
        at a time, by the team's owners into a team they can see; audited and handed to the worker)
        and its progress, hidden from those who can't see the team. 12 cases. The job that moves
        each issue runs them through the issue update command, so it stays on the Node worker until
        R3.3.
  - [x] The team tree: putting a team under a parent or back at the top level (its loops and depth,
        a retired or private parent, members the parent must already have, guests aside), with what
        leaving a parent undoes (inheritance, statuses, the parent's labels copied onto the team,
        its open cycles); sub-team access (restricted opens a private sub-team to the parent's
        members, everyone's access rechecked); inheritance (statuses remapped by kind, both ways).
        17 + 11 + 15 cases. Four rules broken on purpose fail these suites.
  - [x] Workflow statuses: adding one (any kind but triage, at the end of the order), renaming,
        recoloring and ordering (positions renumbered 0…n-1, past the end means last), deleting one
        in favor of another of the team (a team keeps one of each kind). 17 cases. Moving a deleted
        status's live issues runs each through the issue update command, so until R3.3 Rust refuses
        a status that live issues are in (Node does it); deleted and archived issues move here.
  - [x] Labels: workspace labels (admins) and team labels (the team's workflow managers), one name
        per scope whatever the case, groups one level deep (same scope, not archived), changes
        synced field by field, deleting (off every issue, a group's labels ungrouped), archiving
        (groups with their labels, a restored label's group back), merging (once per issue, never
        across teams or into a group, no two labels of one group), turning a label into a group,
        and usage counts for issue and project labels. 19 + 17 cases. Four rules broken on purpose
        fail these suites. Putting labels on issues comes with the issue commands (R3.3), project
        labels with projects (R3.5).
  - [x] The family's REST routes on Rust, then cut over.
    - [x] `clyra-api` crate with the family's routes, mounted in `clyra-server`: `/me` and the
          profile routes, workspace creation and settings, members, invitations (list, search,
          revoke, accept, decline, preview), teams with their members, visibility, tree, pins,
          retiring, deleting and issue moves, and label usage. Callers are a session or a personal
          API key (hashed lookup, revoked, expired and suspended-owner keys refused, use recorded
          once a minute, `keyMayCall` limits); audit entries get the client IP and user agent.
          Inviting stays on Node while invitations are emailed (R5.3); with `CLYRA_EMAILS=none`
          Rust answers the links. 27 Rust cases and 15 parity cases on both servers; two rules
          broken on purpose fail them. Known differences: a body field of the wrong type is
          refused as "Invalid input" on that field (Zod names the expected type), an unreadable
          body reads as `{}` where some Node routes answer 500, and an id that isn't a uuid is
          answered as an unknown one (Node answers 500).
    - [x] Cut over: one path pattern, `RUST_ROUTE` in `apps/web/dev/rust-first.ts`, routes them to
          Rust in dev and in Caddy (a test keeps the two equal); inviting stays with Node. Rust is
          tried first and Node answers while it is down: a read always, a write when Rust refused
          the connection, so no write is sent twice. Writes with bodies go through the dev proxy.
- [ ] **R3.3 Issues** (create, update, move, archive, relations, labels, SLAs, search).
- [ ] **R3.4 Comments, reactions, rich docs, attachments.**
- [ ] **R3.5 Projects, milestones, updates; initiatives; cycles.**
- [ ] **R3.6 Documents, document access and versions; views.**
- [ ] **R3.7 Notifications, subscriptions, favorites, reminders.**
- [ ] **R3.8 API keys, audit log, archive, visibility.**

## R4: writes

- [ ] **R4.1 `/sync/mutate`.** Every op through the Rust commands, exactly-once by `client_transaction`.
      Cut over once R3 is complete. From here on, every write happens in Rust.

## R5: worker

- [ ] **R5.1 Queue and outbox relay** (from R0.7), with idempotent handlers.
- [ ] **R5.2 Jobs:** `notify.fanout`, `reminders.fire`, `slas.notify`, `cycles.schedule`,
      `team.move_issues`, `documents.versions`, `richtext.snapshot`, `maintenance.prune`.
- [ ] **R5.3 Email:** lettre and the templates, tested against Mailpit.
- [ ] **R5.4 Cut over the worker role.** Stop the Node worker; pg-boss tables drained, then dropped
      (expand → contract).

## R6: rich text and collab

- [ ] **R6.1 `clyra-richtext`** complete against the fixture corpus from R0.3.
- [ ] **R6.2 `/collab`** on yrs with the Hocuspocus protocol, loading and saving through commands. Cut over.

## R7: cache

- [ ] **R7.1 `clyra-cache`:** Valkey through fred, moka when it's down, same keys and lifetimes.

## R8: auth

- [ ] **R8.1 Sessions and cookies** written by Rust, compatible with the ones Better Auth wrote.
- [ ] **R8.2 Sign-in methods:** email code, password, Google, OIDC, SAML (ADR-0014), passkeys; rehash
      passwords with argon2id on sign-in.
- [ ] **R8.3 Rate limits** and the production/development settings of today.
- [ ] **R8.4 Cut over `/api/auth`.** Better Auth removed; ADR-0005 superseded.

## R9: GraphQL (replaces plan 08 CE9–CE14)

- [ ] **R9.1 `clyra-graphql`** with async-graphql at `/graphql`: context from session or API key,
      DataLoaders, depth and complexity limits, persisted queries, no anonymous introspection in
      production.
- [ ] **R9.2 Schema for what the store doesn't hold:** search, archive, history, audit log, settings;
      keyset pagination with connections.
- [ ] **R9.3 Public API:** mutations over the same commands; SDL exported for `@clyra/graphql-client`
      (gql.tada); API docs. Security review with the `owasp-security` skill.

## R10: remove Node from the server

- [ ] **R10.1 Delete** `apps/server` and `packages/{commands,api,sync,auth,jobs,collab,email,cache,config,db}`.
      `packages/domain` keeps only generated files and browser-only rules; `packages/richtext` keeps
      the browser editor schema.
- [ ] **R10.2 Image:** distroless or scratch, one binary and the SPA. `deploy/` and compose files updated.
- [ ] **R10.3 Tooling:** `pnpm dev` runs `cargo watch` and Vite; husky runs `cargo fmt --check` and
      clippy with Biome; `pnpm test` runs nextest and Vitest; dependency-cruiser rules for removed
      packages dropped.
- [ ] **R10.4 Docs:** CLAUDE.md, design 01, the skills (`new-command`, `db-migration`, `write-tests`)
      rewritten for Rust; ADR-0001 marked superseded.

## R11: prove it

- [ ] **R11.1 Targets** from design 05 §6 measured with the R0.1 load script, and recorded.
- [ ] **R11.2 Soak test:** 24 hours at steady load with no memory growth.

---

## Relation to plan 08

- **Keep going in plan 08:** CE2 (re-renders), CE4–CE8 (partial loading, IndexedDB, persisted
  transactions), CE15–CE18 (service worker, startup, workers, undo). They're browser work and fix
  what users feel now.
- **Moves here:** CE3's registry is declared in `clyra-domain` and generates the TypeScript side
  (R1.5). CE9–CE14 become R9. CE10's auth context is R1.7 and R8.
- **Order:** R0 can run while CE2 finishes. The server side of CE4, CE5 and CE8 (partial keys, closed
  issues, archive ops) is built in Rust once R2 and R4 have moved those endpoints.

## Open questions (yours to answer before R0.8)

1. **Go/no-go criteria:** are the design 05 §6 targets the right bar, or is the single binary for
   self-hosters reason enough on its own?
2. **Product pace:** how much product work pauses while R3 runs? The plan assumes bug fixes only on
   the Node side of a family that is being ported.
3. **Rule duplication:** is generated types and schemas plus shared fixtures acceptable, or do you
   want the domain compiled to WebAssembly and used in the browser despite the bundle cost?
4. **SAML:** if R0.5 shows samael isn't good enough, is SAML through an external IdP bridge (OIDC to
   the app) acceptable?
