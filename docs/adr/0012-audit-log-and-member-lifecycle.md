# ADR-0012: Audit log written by commands and one auth-hook command; member suspension; usernames

**Status:** Accepted · 2026-12-25

## Context

Batch 1 of the Linear-parity plan (`docs/plan/02-linear-parity.md`) adds a workspace audit log, member
suspension and usernames. Three rules from the earlier ADRs are under pressure:

- Every write goes through `packages/commands`, and auth hooks may not write to the database (ADR-0005), yet
  sign-in and sign-out must reach the audit log.
- A Better Auth account is not tied to one workspace, but audit entries are per workspace.
- Removing someone from a workspace used to mean deleting their membership, which loses who did what and breaks
  the foreign keys that history points at.

## Decision

- **Audit entries live in `audit_entry`, one table for all workspaces**, and are never put on the sync stream.
  They are read over REST (`GET /api/v1/workspaces/:id/audit`, newest first, UUIDv7 id as the cursor) by
  workspace owners only. A refused read is itself logged (`audit_log.access_denied`).
- **Commands write entries with `audit(tx, ctx, …)` inside their own transaction**, so an entry exists exactly when
  the change does. The API passes the request's IP and user agent in `CommandContext.request`. Writes that arrive
  through `/sync/mutate` carry no request info; the actor is still recorded.
- **Auth hooks call one command, `recordAuthEvent`.** It is the only database write an auth hook makes besides
  the principal row Better Auth creates. Session `create.after` records `user.login` with the sign-in method
  derived from the endpoint path; session `delete.after` records `user.logout` only for `/sign-out`. Revocations
  are recorded by the sessions API, and expiry cleanup is not an event. A failure to record is logged and never
  blocks a sign-in.
- **Account events fan out to every workspace the user is an active member of.** The same sign-in shows in each
  workspace's log, and a suspended membership stops receiving them.
- **Retention is an operator setting**, `CLYRA_AUDIT_RETENTION_DAYS` (default 90). The daily `maintenance.prune`
  job deletes older entries in bounded batches.
- **Members are suspended, not deleted.** `member.status` is `active` or `suspended`; every access check
  (`loadActor`, `requireRole`, the sync hub and the collab server) requires `active`. Suspension takes effect
  live: the sync hub recomputes groups and closes the socket (4003), the collab server re-checks access every
  30 s. Leaving a workspace suspends your own membership. The last active owner can't be suspended or leave.
- **Usernames are unique per account**, generated at sign-up from the name or email (Better Auth
  `user.create.before`), changeable in settings, and shown instead of full names when a person turns off
  "Display full names".
- **Personal API keys (A4) act as their owner, narrowed.** A key belongs to one workspace and stores only a
  SHA-256 of its `clyra_…` secret, which is shown once. `Authorization: Bearer` requests resolve to the owner plus
  an `ApiKeyGrant` carried in `CommandContext.apiKey`. `activeRole` refuses other workspaces and caps `read` and
  `write` keys at member rights; `loadActor` narrows visible teams to the key's list. At the route level,
  `read` keys may only GET, and no key may manage keys, sessions or the account. A key stops working when it is
  revoked, expires, or its owner is no longer an active member. It skips the workspace sign-in restrictions
  because a session that passed them created it. Entries written through a key have `actor_kind = api_key`.

## Consequences

- `packages/auth` now depends on `@clyra/commands` (no cycle; the commands layer doesn't import auth).
- Adding an audited action means adding its type to `AUDIT_EVENT_TYPES` in `@clyra/domain` and one `audit()`
  call in the command.
- IPs come from the first `X-Forwarded-For` hop, else the socket peer. Trusting only known proxies is left to
  the IP allowlist work (E4); until then a client behind no proxy can spoof the header.
- Enterprise filters (actor, IP, date range), export and streaming build on the same table in `ee/` (L5).
