---

name: owasp-security
description: Check Clyra code against the OWASP Top 10 (2025), mapped to this codebase's commands, sync groups, auth, API routes, uploads and rich text. Use when writing or reviewing anything that touches permissions, auth, tokens, user input, files, queries, sync, jobs, dependencies or error handling, and before committing such changes.
---

# OWASP Top 10 for Clyra

Source: [OWASP Top 10:2025](https://owasp.org/Top10/). Each category below lists the Clyra-specific
places where it bites and what to check. Work through the relevant ones for the change at hand;
for a full review, all ten. Report findings with file:line, a concrete exploit scenario, and the
fix. Don't report theory without a path to it in this code.

## A01 Broken Access Control (the big one here)

Clyra is multi-tenant: workspaces, teams (public, private, sub-teams), guests, documents shared
by link. Most real bugs will be here.

- **Every command authorizes.** In `packages/commands`, each mutation calls `loadActor` and
  `authorize`/`can` (`src/policy.ts`) inside its transaction, and scopes every lookup by
  `workspaceId`. Check: an id from input (issueId, labelId, projectId, parentId, milestoneId,
  cycleId, assigneeId…) is loaded _with_ `workspaceId` and a visibility check, never trusted bare.
  A guest or non-member of a private team must get `not_found`, not `forbidden` (no existence leak).
- **Cross-entity references.** When input links two things (issue → project, milestone →
  project, label → team, sub-issue → parent, relation → other issue), check both ends are in the
  same workspace and the actor can see both. Team labels only on that team's issues.
- **Sync groups are access control.** `appendSyncActions` with the wrong group (`ws:` instead of
  `team:` for a private team's row, see `teamRowGroups`) pushes data to people who can't see it.
  Check the group for every new synced model and every move (team change, privacy change,
  document share) — the old audience must get a delete, the new one an insert.
- **Read paths too.** `/sync` bootstrap and `/api/v1` GET routes must filter by the same
  visibility as commands. Search, archive, notifications, attachments and document links are
  common leaks.
- **Routes stay thin** (`packages/api`): parse → command → JSON. A route that queries the DB
  directly skips the policy. Session or API key (`api-key-access.ts`) must resolve to a principal
  and workspace before any command runs; API key scopes must limit what it can do.
- **IDOR in files:** attachment and upload URLs (`packages/api/src/files.ts`,
  `readableAttachment`) check the reader can see the owning issue/doc.

## A02 Security Misconfiguration

- `apps/server/src/app.ts` uses `secureHeaders` (CORP same-origin). New responses that serve
  user files need `Content-Type` from an allowlist, `X-Content-Type-Options: nosniff`, and
  `Content-Disposition: attachment` for anything that could render as HTML/SVG.
- Auth rate limiting (`packages/auth`) is off only in development; never default it off.
- Env comes from `packages/config` (Zod). New settings get safe defaults; production must fail
  closed when a secret is missing. Never log or print `.env` values.
- CORS stays closed (same-origin SPA). Don't add `*` origins or credentials to third parties.

## A03 Software Supply Chain Failures

- New dependencies: free, AGPL-compatible (CLAUDE.md), actively maintained, from the expected
  publisher, pinned by the lockfile. Prefer the TanStack family and packages already in the tree.
- No install scripts from unknown packages; no copying code from untrusted gists.
- `ee/` must not be imported by core (dependency-cruiser enforces it).

## A04 Cryptographic Failures

- Tokens (invitations, API keys, sessions) are random (`crypto.randomBytes`) and stored hashed
  (SHA-256, see `invitations.ts`, `api-keys.ts`); only the hash is queried. Show secrets once.
- Compare secrets in constant time (`timingSafeEqual`) when comparing raw values.
- `CLYRA_SECRET_KEY` signs/encrypts; never reuse it for unrelated purposes or derive weak keys
  from it. No home-made crypto; no MD5/SHA-1 for security.
- Cookies: `HttpOnly`, `Secure` in production, `SameSite=Lax` or stricter (Better Auth config).

## A05 Injection

- **SQL:** Drizzle query builder, or the `sql` template with interpolated values (parameterized).
  Never `sql.raw()` or string-concatenate user input into SQL, including `ORDER BY` columns —
  map user choices to known columns.
- **XSS:** React escapes text. Danger spots: `dangerouslySetInnerHTML` (only KaTeX with
  `trust: false` in `math-dialog.tsx` and the static theme boot script in `__root.tsx`; any new
  one needs a sanitizer and a reason), markdown/rich text rendering (`packages/richtext` must
  keep its schema allowlist — no raw HTML nodes, `javascript:`/`data:` URLs stripped from links
  and images), user-supplied URLs in `href`/`src` (allow `http(s):`/`mailto:` only), SVG uploads.
- **Email templates** (`packages/email`): escape user values (names, titles) in HTML emails.
- **Header/redirect injection:** redirects go only to same-origin paths (invite links, OAuth
  `callbackURL`).

## A06 Insecure Design

- Server-authoritative sync: the client's optimistic state is a guess; the server revalidates
  everything in `/sync/mutate` (`opSchema` whitelist, then the command). Never accept a field the
  command doesn't validate with its `@clyra/domain` schema.
- Limits on everything a user can multiply: list lengths in schemas (`.max()`), upload size,
  batch sizes, invitation counts, relation depth (sub-teams, initiatives). Missing caps = DoS.
- Destructive actions: confirm, soft-delete with a restore window (teams, issues, documents),
  audit them.

## A07 Authentication Failures

- Better Auth owns sign-in, sessions, OAuth, email verification. Don't hand-roll session checks;
  use the existing middleware (`sessions.ts`).
- Invitation acceptance checks the signed-in email matches the invite (`acceptInvitation`) and
  requires a verified email for the id-based path. Keep both.
- Session revocation on password change, member suspension (`suspendMember`) and removal must
  cut off `/sync` WebSockets and API access promptly.
- Rate-limit anything that sends email or checks a secret (sign-in, codes, invites).

## A08 Software or Data Integrity Failures

- Job handlers (`packages/jobs`) are idempotent and re-check permissions/state when they run;
  an outbox event is a hint, not proof the actor may still act.
- `/sync/mutate` is exactly-once by mutation id; don't add a path that applies a mutation twice.
- Imports (Jira importer, uploads) validate structure with Zod before writing, through commands.
- Don't deserialize untrusted data into code (`eval`, `new Function`, YAML with custom tags).

## A09 Security Logging and Alerting Failures

- Security-relevant commands write an audit entry (`audit(...)`): role changes, invites, member
  suspension, API keys, sharing, deletions, security settings. New sensitive commands must too.
- pino logs: include principal/workspace ids and request ids; never tokens, passwords, cookies,
  full request bodies, or email contents.

## A10 Mishandling of Exceptional Conditions

- Commands throw `CommandError(code, message, field)`; the API maps codes to 400/403/404/409
  (`packages/api/src/index.ts` `onError`). Unknown errors return a generic 500 — no stack traces,
  SQL, or internal ids in responses.
- Fail closed: a permission check that throws, a missing row, or an unreachable Redis (cache only,
  ADR-0009) must deny or fall back to Postgres, never allow.
- Transactions: partial failures roll back; don't catch-and-continue inside a command
  transaction. Background jobs retry safely (A08).

## How to report

For a review, list findings most severe first:

- **Where:** `path:line`
- **Category:** A0x
- **Scenario:** who does what, and what they gain (e.g. "a guest sends `/sync/mutate` with another
  team's label id and attaches it to an issue they can see")
- **Fix:** the smallest change, in the command layer where possible
- **Test:** the DB integration test that would have caught it (`packages/commands/src/*.test.ts`)

Prefer fixing in `packages/commands` and adding a permission test over patching the UI.
