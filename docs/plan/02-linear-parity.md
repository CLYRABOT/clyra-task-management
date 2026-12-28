# Clyra Linear-parity backlog

**Status:** Draft for founder review
**Date:** 2026-12-24
**Purpose:** Work through Linear's docs one batch at a time and turn each into a checklist Claude Code can follow.
The milestones in [01-implementation-plan.md](01-implementation-plan.md) still set the order. This file holds the detail.

How to use it:

- Each batch lists the Linear pages it covers, what Clyra already has, open decisions, and then tasks.
- Task IDs (`S3`, `P4`, …) are stable, so use them in branch names and commit messages: `feat(search): S3 server FTS`.
- A task is done when it meets the [definition of done](01-implementation-plan.md#4-definition-of-done-every-task)
  and `pnpm lint && pnpm typecheck && pnpm test && pnpm deps:check && pnpm build` passes. UI tasks also need `pnpm e2e`.
  Then tick the box here and in the main plan if it maps to an item there.
- Linear's paid tiers map to our editions like this: Free/Basic → **Community (AGPL core)**; Business/Enterprise →
  **Enterprise (`ee/`)**, unless a decision below says otherwise. Phase 1 has no AI, so skip anything MCP or agent related.
- Don't copy Linear's UI text or assets. Build the behavior in Clyra's own design system.

---

## Batch 1: search, profile, security and access, login methods, SAML, SCIM, app approvals, audit log

Sources: [search](https://linear.app/docs/search) · [profile](https://linear.app/docs/profile) ·
[security & access](https://linear.app/docs/security-and-access) · [login methods](https://linear.app/docs/login-methods) ·
[SAML](https://linear.app/docs/saml-and-access-control) · [SCIM](https://linear.app/docs/scim) ·
[third-party app approvals](https://linear.app/docs/third-party-application-approvals) ·
[audit log](https://linear.app/docs/audit-log)

### 1.1 What Clyra has today

| Area      | State                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth      | Better Auth with email + password, verification, password reset, optional Google, invite-only sign-up, 30-day sessions refreshed daily (`packages/auth/src/index.ts`) |
| Roles     | `member_role` = owner, admin, member, guest. Membership has **no status**, so nobody can be suspended                                                                 |
| Profile   | `updateProfile`, `updateTimeZone`, `updatePreferences` in `packages/commands/src/profile.ts`. `user` has name, email, image. **No username**                          |
| Settings  | `/$workspace/settings` and `/$workspace/members` are placeholders. Only `settings_.notifications` is real                                                             |
| Search    | Not started (M3). No FTS columns in the schema                                                                                                                        |
| API keys  | Planned in M4                                                                                                                                                         |
| `ee/`     | Empty. License and capability checks (design §10) don't exist yet                                                                                                     |
| Audit log | Design §12 says "basic in Community, export and streaming in Enterprise". Nothing built                                                                               |

### 1.2 Decisions for the founder (answer before starting the affected tasks)

| #   | Question                                                                                                   | Proposal                                                                                                                    | Blocks |
| --- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| D1  | Is **restrict login methods** Community or Enterprise? (Linear: Business)                                  | **Community.** It's cheap, and self-hosters expect it. IP allowlist, SAML and SCIM stay in `ee/`                            | W2     |
| D2  | Should signing out end **every** session, as Linear's docs say?                                            | **No.** Sign out ends this session, plus an explicit "Sign out of all other sessions" button (A1)                           | A1     |
| D3  | Session location: show a city or country next to each session? That needs a GeoIP database                 | Show IP + browser/OS only. Add optional GeoIP (MaxMind GeoLite2 file path in env) later                                     | A1, L2 |
| D4  | Auth events (login, logout) must reach the audit log, but the rules say auth hooks may not write to the DB | ADR: auth hooks call one command, `recordAuthEvent`, the only write besides the principal row. Same transaction rules apply | L1     |
| D5  | Should SAML/SCIM wait until after the Phase 1 beta? `ee/README.md` says `ee/` stays empty in Phase 1       | **Yes.** Build Community tasks now. Section E stays specified but parked until E0 (licensing) is scheduled                  | E\*    |
| D6  | Self-delete of a user account (GDPR, design §12)? Linear has none                                          | Later, with the GDPR export/delete work. Not in this batch                                                                  | —      |
| D7  | Audit log retention                                                                                        | 90 days by default; self-hosters can change it with `CLYRA_AUDIT_RETENTION_DAYS`                                            | L3     |

### 1.3 Shared foundations (do these first; later tasks depend on them)

- [x] **F1 Member status.** Add `member.status` enum (`active`, `suspended`) plus `suspended_at` and `suspended_by` (expand migration,
      default `active`). Every workspace access check (policy engine, API, `/sync` bootstrap and WS, `/collab`) treats
      `suspended` like "not a member". Suspension takes effect on the next request and drops open WS/collab connections. Commands:
      `suspendMember`, `unsuspendMember` (owner/admin; nobody can suspend the last active owner). Sync groups update so the
      suspended user stops receiving `ws:` and `team:` deltas. Tests cover each surface. _Needed by P6, SCIM, IP rules._
- [x] **F2 Username.** Add `user.username` (unique, lowercase, `[a-z0-9._-]{2,32}`). Fill it from the name, falling back to the
      email local part, and append a number on collision. Write a domain helper `generateUsername(name, email, taken)` that
      SAML JIT and SCIM can reuse. Backfill existing users in the migration (expand → backfill → `NOT NULL`).
- [x] **F3 Settings shell.** Replace the placeholder settings with a two-section layout: **Account** (Profile, Preferences,
      Notifications, Security & access) and **Administration** (Workspace, Members, Teams, Security, Audit log). Admin sections
      are only visible to owners/admins, and the server enforces the same rule. Routes are thin and live under
      `apps/web/src/routes/$workspace/settings/…`. Each page lives in its feature folder (`apps/web/src/features/settings/`)
      per `apps/web/CLAUDE.md`. Move the existing notifications page in.
- [x] **F4 Display name helper.** Write `displayName(user, viewerPrefs)` in `@clyra/domain`. Every place a person's name is
      shown (mentions, assignee, avatars' tooltips, inbox, activity) uses it. Groundwork for P3.

### 1.4 Search (M3 "Search" item, detailed)

- [x] **S1 Query parser** in `packages/domain/src/search/`: a pure function `parseSearchQuery(text) → { ids, phrases, terms, mentions }`.
  - Identifiers match `KEY-123` and the shorthand `key123`, case-insensitive.
  - `"quoted"` text is an exact phrase. Unquoted words drop this stop-word list: a, an, and, are, as, at, be, but, by,
    for, if, in, into, is, it, no, not, of, on, or, such, that, the, their, then, there, these, they, this, to, was,
    will, with.
  - `@token` becomes a mention that the UI resolves to a filter chip (team, user, status, label).
  - Unit tests, plus property tests that the parser never throws.
- [x] **S2 Local instant search** over the synced replica (sync-client collections). It matches titles and identifiers with
      prefix/partial-word matching and ranks results by state group in this order: unstarted + started, backlog, completed,
      canceled, archived. It must respond in under 50 ms on the 10k fixture.
- [x] **S3 Server full-text search** (migration via the `db-migration` skill):
  - Add a generated `tsvector` column with a GIN index on `issue` (title weight A, description markdown weight B).
  - Add the same for `comment.body_md`, and for documents once they exist (project/initiative docs, updates).
  - `GET /api/v1/workspaces/:id/search?q&include_archived&sort=relevance|updated|created&cursor`, capped at 500 results.
  - Visibility goes through the policy engine: private teams and guest team grants are applied **in SQL**, never filtered
    after the query.
  - The exact-ID rule: a query that is exactly one identifier puts that issue first even when it's archived and
    `include_archived` is off, as long as the user can see it and it matches the active filters.
  - Unquoted terms use `websearch_to_tsquery` with the `simple` config plus prefix matching. Quoted text uses a phrase match.
  - Integration tests cover a private-team leak (a member can't find issues in a team they're not in) and guest scope.
- [x] **S4 Search screen.** `/` and a sidebar magnifier button open it.
  - It merges local results (instant) with server results (debounced 150 ms) and highlights matched terms in titles.
  - Controls: an "Include archived" toggle, a sort menu (relevance / last updated / last created), a filter menu that reuses
    the M3 filter AST, and `@` mentions that become filter chips.
  - The empty state shows **recent searches** (stored locally per user + workspace, 10 max, clearable) and **recent issues**.
  - Tabs: All, Issues, Projects, Documents.
  - e2e: search by title, by `KEY-123` and by `key123`, by a quoted phrase, by archived issue ID, and confirm the
    private-team issue is hidden.
  - _Done without:_ the Documents tab (no documents yet) and the filter menu (waits for the M3 filter AST); `@`
    chips cover team, assignee, status and label. Archived-issue ID search and the private-team check are covered by
    the command integration tests; opening an archived result needs an archive view (the replica holds no archived issues).
- [x] **S5 Find in view** (`Ctrl/⌘+F` inside list, board and inbox views): an inline box next to Display options that filters
      the current view by title as you type. It's transient: it isn't saved into the view, and `Esc` clears it. Only take over the
      shortcut while focus is in the app shell, not inside an editor or input.
- [x] **S6 Recent issues.** Track recently opened issues locally (last 50, per user + workspace). `O` then `I` opens a quick
      picker that matches title and ID. Add a clock button in the top bar.
- [ ] **S7 Command palette scopes** (depends on the M3 palette item). Typing a prefix plus space scopes the palette: `i ` issues,
      `p ` projects, `u ` users, `t ` teams, `l ` labels, `f ` favorites, `d ` documents. Typing an exact identifier + `Enter`
      opens that issue. Add "Find in view" and "Open issue" commands.

### 1.5 Profile and account (Settings → Account → Profile / Preferences)

- [x] **P1 Profile page.** Name, username (F2, with an availability check using the same Zod schema on client and server), and
      avatar. Avatar upload/crop goes through the existing uploads path; "Remove" falls back to an initials avatar. Validate type
      (png/jpg/webp/gif) and size (≤ 5 MB). All writes go through `updateProfile` and its sync actions (`user:` group plus
      the `ws:` groups that show the user).
- [x] **P2 Avatar fallback.** Initials from the first and last name, with a stable colour derived from the user ID. Used
      everywhere through `@clyra/ui`.
- [x] **P3 "Display full names" preference** (per viewer): show full names or usernames for everyone. Stored in
      `user.preferences` via `updatePreferences`, and applied through F4.
- [x] **P4 Change email**, which applies to the user account in every workspace:
  - The user hovers the email, clicks the pencil, and enters a new address. Confirmation links go to **both** the old and the
    new address, and the change happens only after both are clicked. Tokens expire after 24 h and are single use.
  - Use Better Auth's change-email flow if it supports dual confirmation. Otherwise build a small `email_change` table
    whose command writes the change only once both tokens are confirmed. Emails go through the outbox, never sent inline.
  - Refused when the email is managed by SAML/SCIM (E-section flag) or the new address already exists.
  - Audit event `user.email_changed`.
- [x] **P5 Connected accounts.** List linked sign-in providers (Better Auth `account` rows: Google, later GitHub/OIDC) and
      integrations (GitHub, from M4), with "Disconnect". Refuse to remove the last way the user can sign in.
- [x] **P6 Leave workspace.** Command `leaveWorkspace`: sets the user's own membership to `suspended` (F1) and removes team
      memberships from sync. The last active owner can't leave and is told to transfer ownership first. A confirmation dialog
      explains that an admin must unsuspend them to return. Afterwards the user lands on another workspace or onboarding.
- [x] **P7 Members admin (Administration → Members).** List with role, status, last seen, and join date. Actions: change role,
      suspend/unsuspend (F1), resend or revoke invites (existing commands), and a "Suspended" filter. Owners/admins only.

### 1.6 Security & access (Settings → Account → Security & access)

- [x] **A1 Sessions.**
  - Show the current session first, then all others. Each row shows browser + OS (parsed user agent), IP, last active, and
    created date, and clicking a row shows its details.
  - "Revoke" on one session, and "Revoke all other sessions" (Better Auth `revokeSession` / `revokeOtherSessions`).
    Revocation must also evict the Redis session cache and close that session's open WS/collab connections.
  - Confirm that inactive sessions expire after 30 days: today `expiresIn` is 30 d with a daily refresh, which is the same
    thing. Add a test.
  - Audit `session.revoked`.
- [x] **A2 Passkeys.** Better Auth passkey plugin (check the license is AGPL-compatible and write it down in the PR). Register
      several passkeys, name, rename and delete them, and sign in with "Continue with passkey" on `/login`. e2e uses Playwright's
      virtual authenticator. Audit `passkey.added` / `passkey.removed`.
- [x] **A3 Email link + code sign-in** (the design promises magic link). "Continue with email" sends one email containing
      both a sign-in link and a 6-digit code that can be typed into an "Enter code" field. Both expire after 10 min and are single use. Rate-limit
      the same way as `/sign-in/email`. The email goes through `@clyra/email` templates. e2e reads the email from Mailpit.
- [x] **A4 Personal API keys** (merge with the M4 item). Create a key with a label, a scope (`read`, `write`, `admin`), optional
      team restriction, and optional expiry. Show it once and store only its hash. List keys with last-used time and revoke
      them. A key works only while its owner's membership is `active`. Audit `api_key.created` / `api_key.revoked`.
- [ ] **A5 Authorized applications.** _Blocked until the OAuth provider (ADR-0005) exists._ List OAuth apps the user granted,
      with their scopes, and offer "Revoke access" (deletes the grant and tokens).

### 1.7 Workspace security (Settings → Administration → Security)

- [x] **W1 Security settings store.** A `workspace_security` table (or `workspace.security` jsonb validated by a domain
      schema) and the command `updateSecuritySettings` (owner/admin, audited as `security.settings_changed` with a diff).
- [x] **W2 Restrict login methods** (D1). Admins pick the allowed methods: password, email link/code, Google, passkey, OIDC,
      and SAML later.
  - Record the sign-in method on the session (a Better Auth additional field set at session creation).
  - Workspace access checks (API, sync, collab) refuse a session whose method isn't allowed, with code
    `login_method_not_allowed`, and the UI shows a "Sign in with an allowed method" screen.
  - **Lockout guard:** owners (and admins, if that toggle is on) may use any method.
  - Guests who were invited directly are exempt.
  - Tests cover the guard, the guest exemption, and each surface.
- [ ] **W3 Disable workspace creation for claimed domains** (needs E1). Only admins of the claiming workspace can create new
      workspaces with an email on that domain.
- [ ] **W4 Third-party app approvals.** _Blocked until OAuth apps exist._
  - A toggle: "Require admin approval for new apps". Existing grants stay connected.
  - When a member installs an app they're shown a request screen with an optional reason. Owners/admins get an inbox +
    email notification and can approve or deny it with an optional reason. The requester is notified either way, and a denied
    app shows its reason the next time someone tries it.
  - The Applications page lists approved and denied apps, with "Revoke access".
  - Audit `app.requested`, `app.approved`, `app.denied`, `app.revoked`.

### 1.8 Audit log

- [x] **L1 Audit store and writer.**
  - Table `audit_entry`: `id`, `workspace_id`, `type`, `actor_id`, `actor_kind`, `ip`, `country` (nullable, D3),
    `user_agent`, `auth_method`, `metadata` jsonb, `created_at`. Index on `(workspace_id, created_at desc)` and
    `(workspace_id, type)`.
  - Helper `audit(tx, ctx, type, metadata)` called **inside the command's transaction**. Request info (IP, UA) is passed
    through `CommandContext`.
  - Auth events come from `recordAuthEvent` (D4).
  - Audit entries are **never** put in the sync stream; they're served over REST only.
- [x] **L2 Event catalog** in `@clyra/domain` (`AUDIT_EVENT_TYPES` with a description each, served at
      `GET /api/v1/audit/event-types`). Starting list:
  - `user.login`, `user.logout`, `session.revoked`, `user.email_changed`, `passkey.added`, `passkey.removed`
  - `member.invited`, `member.joined`, `member.role_changed`, `member.suspended`, `member.unsuspended`, `member.left`
  - `team.member_added`, `team.member_removed`, `team.visibility_changed`
  - `api_key.created`, `api_key.revoked`, `webhook.created`, `webhook.updated`, `webhook.deleted`
  - `security.settings_changed`, `export.started`, `workspace.deleted`
  - `integration.connected`, `integration.disconnected`, `app.requested`, `app.approved`, `app.denied`, `app.revoked`
  - Enterprise adds: `saml.*`, `scim.*`, `domain.*`.
- [x] **L3 Retention.** The daily `maintenance.prune` job deletes entries older than `CLYRA_AUDIT_RETENTION_DAYS` (default 90,
      D7), in batches.
- [x] **L4 Audit log page (Community, owner only).** Recent events with actor, type, IP, time, and expandable metadata.
      Filter by event type and offer a "Hide sign-in events" toggle. Cursor pagination. The server enforces owner-only access
      and logs denied attempts.
- [ ] **L5 Enterprise audit (in `ee/`, after E0).**
  - The API gets more filters: actor, actor email, IP, and date range.
  - CSV/JSON export runs as a job and itself writes `export.started`.
  - **Streaming:** signed webhook delivery of each entry, reusing the M4 webhook infrastructure (HMAC, retries,
    SSRF-safe). The envelope has `action`, `actor`, `createdAt`, `data`, `type: "AuditEntry"`, `workspaceId`,
    `webhookTimestamp`, and `webhookId`.

### 1.9 Enterprise identity (`ee/`; parked until E0 is scheduled, D5)

- [ ] **E0 Editions infrastructure.** Capability registry, offline license verification (PASETO v4.public, design §10),
      `requireCapability()` in commands, and `/api/v1/instance/capabilities` for upgrade prompts in the UI. Core never imports
      `ee/` (`pnpm deps:check`).
- [ ] **E1 Domain claims.** Table `workspace_domain` (`domain`, `verification_token`, `verified_at`). A DNS TXT record proves
      ownership. A job re-checks pending domains and a "Verify now" button runs the check on demand. One domain belongs to
      one workspace.
- [ ] **E2 SAML 2.0 per workspace** (`@better-auth/sso`). One SAML and one OIDC provider per server shipped in the core
      (ADR-0014). What is left here is providers per workspace, bound to claimed domains (E1).
  - Several IdPs per workspace, each bound to one or more verified domains, and the email domain picks the IdP.
  - Setup shows the ACS URL, entity ID, and SP metadata URL, and accepts IdP metadata as a URL or pasted XML. Edit and
    delete are available later.
  - Login page: "Continue with SAML SSO" (email → IdP redirect), and IdP-initiated login works too.
  - Enforcement: users on SAML domains must use SAML. A toggle, "Allow other methods for other email domains", covers
    contractors. Owners (and admins, if configured) can always fall back, and directly invited guests are exempt.
    Enabling SAML doesn't sign anyone out.
  - **JIT provisioning on first login:**
    - Name comes from `name`, else `firstName lastName`, else `displayName`.
    - Email comes from `NameID`, which must be a valid email.
    - Avatar comes from the first of `avatarurl`, `photo`, `picture`, `profilepicture`, `profilephoto`.
    - Username comes from `generateUsername` (F2).
    - Later logins don't overwrite the profile.
  - Docs pages for Okta, Entra ID, Google Workspace, OneLogin, Authentik, and Keycloak.
- [ ] **E3 SCIM 2.0** (`@better-auth/scim` or our own under `ee/`; requires E2).
  - **Connection:** base URL + bearer token, stored hashed with rotation. Implements `/ServiceProviderConfig`,
    `/ResourceTypes`, `/Schemas`, `/Users`, and `/Groups` with `filter=userName eq`, pagination, and PATCH. Errors use
    SCIM error JSON.
  - **Users:**
    - `userName` = email, accepted only on verified domains.
    - Name comes from `name.givenName + familyName`, else `name.formatted`, else `displayName`.
    - Username comes from `displayName`, with a number appended to keep it unique.
    - Avatar comes from `photos[].value`.
    - `active:false` or DELETE suspends the user (F1) and revokes their sessions, API keys, and OAuth grants.
    - `active:true` unsuspends.
  - **Groups → teams, one to one:**
    - A team setting, "SCIM group name", links an existing team by name. An unknown group creates a new team, and a
      duplicate name gets the suffix " (2)".
    - Group members replace team members, and once linked, team membership is read-only in Clyra.
    - Deleting the group empties the team and makes it private (issues are kept). "Unlink SCIM" in the team's danger zone
      returns the team to manual management.
  - **Role groups:** `clyra-owners`, `clyra-admins`, and `clyra-guests` (names can be changed before first push). They create no
    teams, and while they're linked those roles can't be edited by hand. The default role is member.
  - **Default teams** for new SCIM users.
  - **Manual override:** a toggle that lets admins suspend accounts by hand, for cleaning up members added before SCIM.
  - **Disabling SCIM** rejects further requests, unlinks all teams, and lifts the restrictions.
  - **Email managed by IdP:** set the flag that blocks P4.
  - **Seats:** SCIM-created users count toward seats only after their first login.
  - Integration tests run against recorded Okta and Entra request fixtures.
- [ ] **E4 IP allowlist.** CIDR list per workspace, enforced on API, sync, WS, and collab, using the client IP only from
      trusted proxies (`CLYRA_TRUSTED_PROXIES`). Saving refuses a list that doesn't include the admin's current IP.
      Audit `security.ip_allowlist_changed`.

### 1.10 Suggested order

1. F1 → F2 → F3 → F4 (foundations; small PRs)
2. P1, P2, P3, P7, P6 (profile and members screens, all on F3)
3. A1, A3, A2 (sessions, email code, passkeys); P4, P5
4. L1 → L2 → L3 → L4 (audit, so later work can emit events as it lands)
5. W1 → W2
6. S1 → S2 → S3 → S4 → S5 → S6 → S7 (with the M3 filter AST and palette)
7. A4 with M4; A5 and W4 after the OAuth provider; E0–E4 and L5 when Enterprise work is scheduled

---

## Batch 2: settings mode and the workspace menu

Source: the founder's three Linear screenshots (2026-12-24): the workspace menu with its "Switch workspace" submenu, the
settings Overview page, and the Issue labels page. Builds on F3, which is already done.

### 2.1 What the screenshots show

**Workspace menu** (click the workspace name, top left):

| Item                      | Shortcut      | Notes                                                                                                                                                                    |
| ------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Preferences…              | `G` then `S`  | Opens Account → Preferences                                                                                                                                              |
| Workspace settings        | `G` then `K`  | Opens settings mode (below)                                                                                                                                              |
| Invite and manage members | —             | Members page                                                                                                                                                             |
| Download desktop app      | —             | **Skip**: no desktop app                                                                                                                                                 |
| Switch workspace ▸        | `O` then `W`  | Submenu: account email as header; one row per workspace (logo, name, ✓ on current, digit 1–9 to jump); "Account" label; "Create or join a workspace…"; "Add an account…" |
| Log out                   | `Alt+Shift+Q` |                                                                                                                                                                          |

**Settings mode** is a separate layout, not a page inside the app:

- The **app sidebar is replaced** by a settings sidebar. At the top are "‹ Back to app" and a "Search…" box, followed by
  a scrolling list of grouped links. The page content sits in the same inset rounded panel as the app.
- Groups shown: **Overview**; **Issues** (Labels, Templates, SLAs); **Projects** (Labels, Templates, Statuses, Updates);
  **Features** (AI & agents, Code, Automations, Reviews, Initiatives, Documents, Customer requests). The list scrolls
  further. In Linear the off-screen part holds Administration, the user's teams, and Account. That part is our
  assumption, not in the screenshot.
- **Overview page:** title + subtitle, then a "Complete setup" card listing integrations or features, each with an action
  button (Configure ▾, Connect ▾, Connect GitHub, Create automation), then a "Changelog" row of cards with "View all".
- **Labels page:** the title "Issue labels" with "New group" and a primary "New label" button. Under them are a "Filter by
  name…" box and filter/display buttons, then a table with the columns Name ↓ (colour dot + name), Description, Used in,
  Issues, Last applied, and Created.

**What we leave out** (Phase 1 has no AI, or there's no backing feature): AI & agents, Code, Automations, Customer
requests, Slack/Teams, Download desktop app. The nav shows **only pages that exist**: no "coming soon" items.

### 2.2 What Clyra has today (uncommitted work on this branch)

- `/$workspace/settings/*` routes exist: profile, preferences, notifications, workspace, members, and teams.
  `SettingsLayout` adds a **second nav column inside** the `AppShell` panel, so the app sidebar stays visible. That's the
  main difference from the screenshots.
- `WorkspaceSwitcher` in `features/workspace/components/sidebar.tsx` holds a workspace list, Workspace settings, and Log
  out. A separate `UserMenu` at the bottom has Themes, Notifications, and Log out.
- Commands for issue labels (`createLabel`/`updateLabel`/`deleteLabel`) exist. Labels have `team_id` (null means
  workspace) but **no description and no groups**. `project_label` exists. Project status is a fixed enum.
- `G` then `I` is hand-rolled in `inbox-shortcuts.tsx`. There's no shared key-sequence helper.

### 2.3 Decisions for the founder

| #   | Question                                                               | Proposal                                                                                                                                                                     | Blocks |
| --- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| D8  | Can members (not only admins) open the Issues/Projects/Features pages? | **Yes, read-only.** Members can view labels, and editing follows the existing label permissions in `labels.ts`. Administration stays admin-only                              | N3     |
| D9  | Where do team settings live?                                           | Under a "Your teams" group in the settings sidebar (same page as today's `team/$teamKey/settings`, served by a route under `settings/teams/$teamKey`). The old URL redirects | N1     |
| D10 | "Add an account…" (several signed-in accounts in one browser)          | **Later** (task K4). It needs Better Auth's multi-session plugin and per-account sync stores. The menu leaves it out until then                                              | K4     |
| D11 | Overview "Changelog" cards                                             | Show the instance version and a link to release notes. No cards until there's a release feed (M5 admin panel)                                                                | O1     |
| D12 | Customisable project statuses (Linear lets you rename or add them)     | Read-only list of the 6 fixed statuses now. Custom statuses go in a later batch (schema change)                                                                              | N5     |

### 2.4 Tasks

**Shell**

- [x] **N1 Settings mode layout.**
  - The settings route sets `staticData: { shell: "settings" }`. `AppShell` reads the deepest match and renders
    `SettingsSidebar` instead of `Sidebar` in the same `<aside>` and mobile sheet. Keep one shell so dialogs, the live bar,
    and favorites keep working.
  - Remove the inner nav column from `SettingsLayout`.
  - Pages use the full inset panel with a centred content column (max-width ≈ 720 px for forms, wider for tables).
- [x] **N2 Back to app.** When the user enters settings, store the last non-settings location in `shell-store`. "‹ Back
      to app" and `Esc` (when no input is focused and no dialog is open) return there. If there's none, go to `/$workspace`.
- [x] **N3 Settings sidebar navigation.**
  - Driven by one typed config (`features/settings/nav.ts`): groups → items with `to`, label, icon, `keywords`, and
    `visible(role, capabilities)`.
  - Groups in order: Overview · Issues (Labels, Templates†) · Projects (Labels, Statuses, Updates†, Templates†) · Features
    (Initiatives, Cycles, Triage†) · Administration (Workspace, Members, Teams, Security†, API†, Import/export†, Audit log†,
    owner only) · Your teams (one link per team the user belongs to) · Account (Profile, Preferences, Notifications,
    Security & access†, Connected accounts†).
  - † marks pages from other tasks. Each one is added to the config in the same PR that builds its page.
  - The active item is highlighted. Group headings are muted. The list scrolls on its own while "Back to app" and Search stay pinned.
- [x] **N4 Settings search.** The "Search…" box filters the sidebar items by label and `keywords` as you type (for
      example "invite" → Members, "theme" → Preferences). `↑`/`↓` move through the results, `Enter` opens one, and `Esc`
      clears the box. `/` focuses it while in settings mode.

**Pages**

- [x] **O1 Overview page** (`/settings`, which becomes the default instead of redirecting to Profile).
  - Title and subtitle.
  - A **Complete setup** card with rows that show their real state and an action: invite teammates (→ Members), create a
    team (→ Teams), set up triage (→ team settings, once triage lands), connect GitHub and import from Linear (both
    shown only once M4 builds them).
  - A row is marked done when its condition holds, and the card hides when every row is done.
  - Footer with the instance version and release-notes link (D11).
- [x] **N5 Labels pages: Issues → Labels and Projects → Labels.**
  - One shared `LabelsTable` component from `@clyra/ui` primitives: the title, "New label" (primary) and "New group"
    buttons, "Filter by name…", and sortable columns Name, Description, Used in (teams; "Workspace" when `team_id` is
    null), Issues (or Projects), Last applied, and Created.
  - Each row has inline actions: rename, change colour, edit description, move to group, and delete (with a confirmation
    that shows the usage count).
  - Live from the sync store, and every edit goes through the label commands.
  - Migration (`db-migration` skill): add `description` text to `label` and `project_label`. Add `parent_id` and
    `is_group` to `label` for label groups. A group is one level deep and an issue can have at most one label from a group
    (a domain rule checked in the command).
  - Usage counts and "last applied" come from a server endpoint (or sync aggregates) so they don't scan issues on the client.
- [x] **N6 Project statuses page.** Read-only list of the 6 statuses with icon, colour, and meaning (D12).
- [x] **N7 Initiatives and Cycles feature pages.**
  - Initiatives: a per-workspace on/off toggle (hides the nav item when off) and the default update reminder cadence, once
    it exists.
  - Cycles: a link list to each team's cycle settings.
  - Add a page only if it has at least one real setting. Otherwise leave it out of N3.
- [x] **N8 Team settings under settings mode** (D9). Move `team-settings-page.tsx` to route
      `settings/teams/$teamKey` and redirect the old `team/$teamKey/settings`. The page gets sub-tabs General, Members,
      Workflow (states), and Labels (team labels via `LabelsTable` filtered to the team).

**Workspace menu and shortcuts**

- [x] **K1 Shared key sequences.** Write `useKeySequence` / a registry in `shared/lib/` (two-key sequences within 800 ms,
      ignored while typing in inputs or editors or when a dialog has focus). Move `G` `I` onto it. Register `G` `S`
      (Preferences), `G` `K` (Workspace settings), `O` `W` (open Switch workspace), and `Alt+Shift+Q` (Log out). The future
      shortcut help sheet lists them from the same registry.
- [x] **K2 Workspace menu.**
  - Rebuild `WorkspaceSwitcher` to match 2.1, without the desktop app and "Add an account…" items.
  - Every item shows its shortcut on the right, using `DropdownMenuShortcut`.
  - "Invite and manage members" opens Members with the invite dialog already open (`?invite=1`).
  - Remove the bottom `UserMenu`, since its items now live in the workspace menu and in Preferences, and theme moves into
    the Preferences page.
- [x] **K3 Switch workspace submenu.**
  - The header shows the signed-in email, then the workspaces with their logos and a ✓ on the current one. Digits `1`–`9`
    jump while the submenu is open.
  - "Create or join a workspace…" opens the onboarding workspace step, which lists pending invitations
    (`pendingInvitationsFor`), and shows a count badge when there are pending invites.
  - `O` `W` opens the menu with the submenu already expanded.
- [ ] **K4 Add an account** (D10, later). Better Auth multi-session plugin; the account switcher sits in the submenu
      header; per-account local stores; sign out of one account or all.

**Quality**

- [x] **Q1 e2e** (`e2e/settings.spec.ts`), run at desktop and mobile sizes, and checked with the `ui-verifier` agent
      against the screenshots:
  - Menu → Workspace settings replaces the sidebar, and Back to app returns to the exact previous page.
  - `G` `K`, `G` `S`, and `Esc` work.
  - Search filters the nav.
  - A member sees no Administration group, and typing an admin URL directly shows `AdminOnly`.
  - Create, rename, group, and delete a label.
  - Switch workspace from the submenu and with a digit key.

### 2.5 Suggested order

N1 → N2 → N3 → K1 → K2 → K3 → N4 → O1 → N5 → N8 → N6 → N7 → Q1 (K4 later)

---

## Later batches

Later batches live in their own files:

- [Batch 3: teams](03-teams.md) (teams, private teams, sub-teams, default team pages)
