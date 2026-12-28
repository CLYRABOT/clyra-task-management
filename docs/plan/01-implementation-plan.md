# Clyra implementation plan: Phase 1 (MVP)

**Status:** Draft for approval
**Date:** 2026-12-23
**Based on:** [system design v0.3](../design/01-system-design.md) · [ADRs](../adr/README.md)
**Detailed backlog:** [Linear-parity tasks](02-linear-parity.md) (search, profile, auth, security, audit, …)

Phase 1 delivers a solid, fast core tracker that teams can self-host. It contains **no AI**. AI, agents and MCP are Phase 2.

---

## 1. Roles

| Who                         | Responsibility                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Founder**                 | Product decisions and priorities, accounts and legal (domain, GitHub org, licenses), design taste and reference screens, design-partner outreach, reviewing and merging PRs |
| **Claude (in Claude Code)** | Writing code, tests, migrations, CI and docs per this plan; proposing ADRs when a decision comes up; keeping the plan's checkboxes current                                  |

**Working rules**

- Work happens in small PRs (one feature or fix each), on branches named `feat/…`, `fix/…` or `chore/…`, and each is reviewed by the founder before merge.
- Conventional Commits (`feat(sync): …`). Commits and PRs carry no AI attribution.
- Every PR must pass CI (lint, typecheck, unit tests, integration tests, build).
- New decisions are recorded as ADRs. Changes in scope are recorded in this file.

---

## 2. Milestones at a glance

Durations are rough estimates for one founder working with Claude full time. They will be re-estimated after M0.

| #   | Milestone                | Weeks   | Exit criteria (summary)                                                                                   |
| --- | ------------------------ | ------- | --------------------------------------------------------------------------------------------------------- |
| M0  | Foundations + sync spike | 2       | Monorepo, CI and dev environment work; the sync spike passes ADR-0002's 4 criteria (or we switch to Zero) |
| M1  | Core tracker on sync     | 4       | Sign up → workspace → team → create, edit and move issues, live across two browsers, works offline        |
| M2  | Planning features        | 4       | Projects, milestones, cycles, triage, comments and rich text, custom fields, templates, inbox             |
| M3  | Speed and navigation     | 3       | Views and filters, command palette, full keyboard navigation, search, performance budgets enforced in CI  |
| M4  | Connect and migrate      | 3       | REST API + OpenAPI, webhooks, GitHub integration, Linear / Jira CSV / GitHub importers                    |
| M5  | Ship it self-hosted      | 3       | Compose install under 5 minutes, backups, upgrade tests, admin panel, docs. Then the design-partner beta  |
|     | **Total**                | **~19** | About 4.5 months to beta                                                                                  |

---

## 3. Milestone details

### M0: Foundations + sync spike (weeks 1–2)

**Repo and tooling**

- [x] `git init` · [ ] GitHub repo (private until beta), branch protection on `main` — waiting on GitHub org
- [x] pnpm + Turborepo monorepo with the layout from design §13 (only the packages needed now)
- [x] TypeScript strict config (TS 7), Biome, dependency-cruiser module-boundary rules
- [x] `pnpm db:up` (`deploy/docker/compose.dev.yaml`) → Postgres 17 + pgvector for local development
- [x] `apps/server` skeleton (Hono, config validated by Zod, pino logs, `/healthz`, `/readyz`)
- [x] `apps/web` skeleton, moved to TanStack Start in SPA mode + TanStack Query (ADR-0008) (Vite, React 19, TanStack Router, Tailwind v4)
- [x] Drizzle setup, a migration runner with an advisory lock · [ ] seed script
- [x] Vitest; DB integration tests run against `DATABASE_URL` (local compose or CI service) · [ ] Playwright smoke test
- [x] GitHub Actions CI: lint, typecheck, test, build; Docker image build
- [x] `LICENSE` (AGPL-3.0), `ee/LICENSE` placeholder, `CONTRIBUTING.md` · [ ] CLA decision

**Sync spike (throwaway branch, then rebuilt properly in M1)**

- [x] Minimal `issue` + `sync_action` tables, per-workspace `last_sync_id`
- [x] `/sync/bootstrap` (NDJSON), `/sync/mutate` (idempotent), WebSocket deltas with NOTIFY fan-out
- [x] Minimal client: TanStack DB custom-sync collection (MobX as fallback), IndexedDB store, transaction queue, rebase on delta
- [x] Client-store measurements from ADR-0008: live-query update under 16 ms on 10k issues, offline queue on top of DB optimistic state, cold start from IndexedDB, memory at 10k/50k issues
- [x] Convergence harness: 3 simulated clients × 1,000 random ops with disconnects

**Exit criteria (ADR-0002)**

1. All clients converge to the server state in the harness.
2. Mutation round trip under 100 ms locally; remote delta delivery under 300 ms.
3. 10k-issue bootstrap under 3 s.
4. Revoking team access stops deltas and removes the data on the client.

If any fails and can't be fixed within the second week, we adopt Zero and update ADR-0002.

**Result (2026-12-23): all four criteria passed by a wide margin. See [spikes/sync/RESULTS.md](../../spikes/sync/RESULTS.md).**

### M1: Core tracker on sync (weeks 3–6)

- [x] Auth with Better Auth: email + password, password reset, optional email verification, Google OAuth, rate limiting, invite-only sign-up mode
- [ ] Auth, later: magic link, GitHub OAuth
- [x] SSO: OIDC and SAML sign-in, per server, free ([ADR-0014](../adr/0014-sso-in-core.md), [guide](../self-hosting/sso.md))
- [x] Onboarding: profile → workspace (or join an invitation) → first team → invite teammates, with live app preview
- [x] Workspaces, members, roles (owner/admin/member/guest), invitations by email (send, accept by link, revoke)
- [x] Teams (key, name), team membership; members join public teams on accepting an invitation
- [ ] Teams: private teams, sub-teams
- [x] Workflow states per team with types; default workflow on team creation
- [x] Email delivery: SMTP via nodemailer, log fallback, Mailpit in dev (moves onto the job queue in M2)
- [x] Policy engine (`can(...)`) + sync-group derivation (private teams and guests need a team membership)
- [x] Command layer for workspace, team, state, issue and label
- [x] Production sync engine (from the spike): eager/lazy split, schema version, keepalive, multi-tab leader; cross-node presence (who's online)
- [x] Issues: title, description (plain markdown for now), state, assignee, priority, estimate, labels, parent/sub-issues, relations (blocks, related, duplicate), due date
- [x] Issue identifiers (`ENG-123`), aliases on team move
- [x] Issue history (recorded server-side, served lazily) · [x] activity feed UI
- [x] Basic UI: sidebar, team issue list, board view, issue detail panel, create-issue modal wired to the sync engine; live users in the header
- [x] Offline indicator and pending-changes state; rejected-transaction toasts

**Exit:** two browsers show each other's changes in under 300 ms; an edit made offline syncs after reconnect; a guest sees only invited teams.

**Exit status: met** (e2e, 2026-12-23). Cross-browser latency median 36 ms on the dev stack (`e2e/latency.spec.ts`,
runs alone after the suite); offline edit syncs after reconnect and a guest sees only teams they're added to
(`e2e/m1-exit.spec.ts`). Follow-ups: run e2e in CI; team membership UI (API exists); private teams and sub-teams.

### M2: Planning features (weeks 7–10)

- [x] Projects (multi-team, lead, status, dates), milestones, project page
  - [x] Data model, commands, sync and permissions; create dialog, list, sidebar, issue pickers
  - [x] Project page (overview, live description, milestones, issues)
  - [x] Project activity history
  - [x] Subscriptions (bell on projects; lead and creator auto-subscribed)
  - [ ] Later: progress graph over time, update reminders (needs inbox), resources
        (links and documents; documents are planned in [04-documents.md](04-documents.md))
- [x] Project updates (health: on track / at risk / off track)
- [ ] Cycles: per-team schedule, auto-create, carry over unfinished issues, cycle progress
  - [x] Team settings: enable, duration 1–8 weeks, start weekday, cooldown, upcoming count (max 15),
        auto-add started/completed issues; disabling completes the current cycle and drops upcoming ones
  - [x] Cycle job: create upcoming cycles, end the current one and roll unfinished issues over
  - [x] Cycle on issues (picker, create dialog); cycle pages (current / upcoming / past),
        scope · started · completed, success % (started counts 25%), capacity from last 3 cycles
  - [ ] Cycle filter in issue views; completed issues during a cooldown join the previous cycle
  - [ ] Edit description, move future dates, "Start cycle today" (name editing is done)
- [ ] Triage: per-team toggle, accept / decline / mark duplicate / snooze
- [x] SLAs (Settings → Issues → SLAs): workspace switch and work week, ordered rules (priority, label, team, status type, project → add an SLA of a set duration from escalation or creation, or remove it), default rules on first enable, manual SLA on the issue page, SLA chip on rows and cards, high-risk and breach notifications (`slas.notify` job) · [ ] SLA filter and ordering in views
- [x] Rich text: Tiptap + Yjs via the collab service (Hocuspocus at `/collab`, `rich_doc` table, local-first IndexedDB copy); markdown snapshot job; slash menu, bubble toolbar, checklists, tables with row/column controls, callouts, collapsibles, code highlighting, math, emoji picker · [x] @mentions with member hover cards (online, local time) · [ ] issue links
- [x] Comments with threads and reactions: `comment` (Tiptap JSON, schema-checked, markdown copy) and `comment_reaction`, synced; one-level threads, edit/delete, `comment.created`/`comment.updated` events carry notifiable mentions for the inbox · [x] issue reactions (`issue_reaction`, synced, emoji picker)
- [x] Attachments: private upload to local disk (`attachment` table, member-only download), image paste/drop, file cards · [ ] S3 store, attachments list, trash
- [ ] **Custom fields**: definitions per workspace or team (text, number, select, multi-select, date, user, url); shown in the issue panel and usable in filters
- [ ] **Issue templates** per team and workspace (title, description, status, priority, assignee,
      project, labels, estimate, sub-issues); Alt+C; team default template
- [ ] Issue gaps from the Linear docs review (2026-12-24):
  - [x] Sub-issues: inherit team, priority, project (cycle when active) on create; team rules to
        auto-close the parent when all sub-issues close and close sub-issues when the parent is done
        (team settings page)
  - [x] Comments: resolve a thread (folds to one line; a reply reopens it)
  - [x] Comments: new issue / sub-issue from a comment; comment menu (resolve, copy link/markdown), collapse any thread
  - [x] Relations panel on the issue page: blocks / blocked by / related / duplicate of / duplicated by, add + remove
  - [x] Create dialog: rich description (mentions, formatting; seeds the collab doc), expand, close, related
        links; new issue from a comment quotes it ("@author said in KEY-1:") and links back as related
  - [ ] Create dialog leftovers: attachments before the issue exists, "Add link", hover preview on the
        comment link. AI-suggested title is Phase 2
  - [x] Duplicate issue (optionally with sub-issues): copies properties, labels and the rich description;
        a finished issue's copy starts in the default status; comments and relations stay
  - [ ] Create-by-URL (`/new?title=…&assignee=me…`)
  - [ ] Description history (view and restore earlier versions)
  - [ ] Team rules: auto-close stale issues, auto-archive closed issues; team archive (G then X)
  - [ ] Server drafts for the issue composer; recurring issues
- [x] **Initiatives** (ADR-0010, AGPL core): numbered `I-n`, status / owner / target date / priority, rich
      description; sub-initiatives with several parents (5 levels, no loops); projects linked many-to-many with
      rollup through sub-initiatives; list with Active / Planned / Completed / All tabs as a tree; hidden from
      guests (`wsm:` sync group)
  - [x] Labels (the workspace's project labels) and initiative updates with health and reactions (server and
        sync; the latest update is the initiative's health)
  - [x] List views: Active / Planned / All tabs, display options (grouping, ordering, properties),
        filters (standard and advanced, saved per workspace), inline create; updates on the initiative page
  - [ ] Update reminders; activity tab; progress graph; resources
  - [ ] Drop initiatives from a member's replica when they become a guest (with the role-change command)
- [x] Favorites (ADR-0011): star issues, projects, initiatives, cycles, team views and pages; sidebar section
      with folders and drag to reorder; Alt+F, O then F
- [x] Subscriptions: bell on issues, projects and initiatives (Shift+S); auto-subscribe on create, assign,
      comment and description @mention (an unsubscribe sticks); team bell options; My issues "Subscribed" tab
- [ ] Inbox and notifications: assigned, mentioned, subscribed, state changes; email digest via SMTP
  - [x] Inbox: per-issue rows, read/unread, snooze, delete, J/K U H Backspace, G I; unread badge and tab count;
        fan-out job (`notify.fanout`) with retention in the daily prune; notification settings page
  - [ ] Email (digest or immediate) and reminders
- [x] Outbox + pg-boss: `outbox` written by commands, exactly-once relay to jobs, worker role, cron, daily prune · [x] snapshot job · [x] notification fan-out job
- [x] Trash and restore (30 days): recently deleted issues and projects, undo with ⌘Z
      _Done as:_ the team archive page (Batch 3 T16) restores deleted issues and projects; ⌘Z undo is not built.

**Exit:** a team can run a full two-week cycle in Clyra: triage → plan → work → review progress.

### M3: Speed and navigation (weeks 11–13)

- [ ] Filter AST in `packages/domain`: a client evaluator + SQL compiler, property tests to prove they agree
- [ ] Views: list / board, group by, sort, display options; saved views (personal, team, workspace)
- [ ] My Issues, Active / Backlog / All presets
- [ ] Command palette (⌘K) with actions for everything
- [ ] Full keyboard navigation and shortcuts (j/k, c to create, a to assign, s for status, …); shortcut help sheet
- [ ] Search: instant local search over synced data + server FTS for archived/lazy data
- [ ] Bulk actions on multi-select
- [ ] Performance budgets in CI: bootstrap time on a 10k fixture, mutate p95, app-shell bundle under 300 KB gzipped
- [x] Themes: light/dark/system, 7 accent colours, density, modern/classic layout, 6 bundled fonts, saved per user · [ ] polish pass with founder's reference screens

**Exit:** every common action is reachable by keyboard; filtering 10k issues responds in under 50 ms.

### M4: Connect and migrate (weeks 14–16)

- [ ] Public REST API `/api/v1` from Zod schemas, OpenAPI 3.1 docs, personal API keys, rate limits
- [ ] Webhooks: subscriptions, HMAC signatures, retries, delivery log UI, SSRF protection
- [ ] Releases (after the GitHub App): pipelines, CI access key, issues linked from commits
- [ ] GitHub App: guided setup for self-hosters, PR/branch/commit linking by identifier, magic words, status automation per team
- [ ] Importers as jobs with progress: Linear (API), Jira (CSV), GitHub Issues
- [ ] Data export (JSON/CSV) per workspace

**Exit:** a real team's Linear workspace imports cleanly; PRs move issues automatically.

### M5: Ship it self-hosted (weeks 17–19)

- [ ] Production Dockerfile: multi-arch (amd64/arm64), non-root, about 200 MB, `all|web|worker` roles
- [x] `compose.yaml` (frontend + backend + postgres, [guide](../self-hosting/docker.md)) · [ ] automatic TLS, `.env.example`
- [ ] `install.sh` that writes the compose file and generates secrets
- [ ] Encrypted secrets at rest (`CLYRA_SECRET_KEY`)
- [ ] Admin panel: instance settings, SMTP, auth providers, storage, system health, version and changelog
- [ ] `clyra backup` / `clyra restore` (pg_dump + files), scheduled backups
- [ ] Upgrade tests in CI: every released version → HEAD
- [ ] Prometheus `/metrics`, optional OTLP traces, documented opt-out telemetry
- [ ] Docs: install, upgrade, backup, reverse proxy, Cloudflare Tunnel guide, configuration reference
- [ ] Sign images (cosign), SBOM
- [ ] Load test: 50 concurrent users on 2 vCPU / 2 GB

**Exit:** a fresh Linux VM goes from zero to a running Clyra in under 5 minutes; upgrade from the previous build passes; 3–5 design-partner teams onboard.

---

## 4. Definition of done (every task)

- Code merged to `main` through a reviewed PR with green CI
- Tests: unit tests for logic, integration tests for commands and sync paths, a Playwright test for each new user flow
- Permissions checked through the policy engine; no direct DB writes outside the command layer
- Migrations follow expand/contract
- Keyboard shortcut and command-palette entry added for new actions
- Docs updated when behavior or configuration changes

---

## 5. Checkpoints

| When      | Question                                                    | Possible outcome                            |
| --------- | ----------------------------------------------------------- | ------------------------------------------- |
| End of M0 | Did the sync spike pass?                                    | Continue, or switch to Zero (+1–2 weeks)    |
| End of M2 | Is scope on track?                                          | Trim M3/M4 scope rather than slip the beta  |
| End of M3 | Does it feel as fast as Linear? Founder + 2 outside testers | Fix performance before adding integrations  |
| End of M5 | Design-partner feedback                                     | Plan Phase 2 (AI) and Phase 3 (paid launch) |

---

## 6. What's needed from the founder, and when

| Needed by            | Item                                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Before M0 starts** | Confirm the name "Clyra" (quick trademark search); buy the domain; create a GitHub org + private repo; confirm Node 26 / pnpm / Docker on the dev machine (already verified 2026-12-23)       |
| During M0            | Choose CLA (CLA Assistant) or DCO; approve the AGPL `LICENSE` and `ee/` placement                                                                                                             |
| Before M1 UI work    | 10–20 reference screenshots of Linear flows you like (issue list, board, issue panel, command palette, settings) and any brand direction (colors, logo, font). Placeholders are fine to start |
| During M2            | SMTP credentials for testing email (any provider, or Mailpit locally)                                                                                                                         |
| Before M4            | A GitHub App registered for development (Claude will give the exact settings); a sample Linear workspace / Jira CSV to test importers                                                         |
| During M5            | A Cloudflare account and domain DNS (for docs site and installer); 3–5 design-partner teams lined up                                                                                          |
| Before Phase 2       | Anthropic API account (Commercial Terms); legal review of Anthropic's Usage Policy                                                                                                            |
