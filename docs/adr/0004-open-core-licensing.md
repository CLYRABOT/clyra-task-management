# ADR-0004: AGPL core + `ee/` under a commercial license, offline signed license keys

**Status:** Accepted · 2026-12-23 · SAML moved to the core by [ADR-0014](0014-sso-in-core.md)

## Context

The research found:

- The "open source" label matters against Linear.
- Plane's split into an AGPL repo plus a closed commercial edition forces migrations and phones home every 3 days.
- The Cal.com, Documenso and Twenty `ee/` folder model works.
- Sentry's FSL protects more but loses the open-source label.

## Decision

- `apps/` and `packages/` are AGPL-3.0. `ee/` is under the Clyra Enterprise License: source-visible, with production use requiring a valid key.
- **One build** for all editions. A license token unlocks capabilities.
- Token: PASETO v4.public (Ed25519), verified offline against a public key in the binary. Claims: licensee, plan, seats, features, AI credits, expiry, optional instance ID.
- Soft enforcement: seats allowed up to 110% (trued up at renewal), and a 14-day grace period after expiry. Only paid capabilities turn off, never data access.
- Heartbeat optional. Air-gapped installs use signed usage-report export.
- A CLA (or DCO plus a license grant) from the first external contribution, so the AGPL exception can be sold commercially.
- FSL is the documented fallback if a well-funded competitor resells Clyra as SaaS.

## Consequences

- \+ Upgrading to a paid tier means pasting a key. There's no migration.
- \+ A generous Community edition: GitHub integration, OIDC, importers, BYOK AI.
- − Keys can be stripped from AGPL code by determined users. That's accepted: enterprises pay for support, compliance and the license itself.
- − SAML, SCIM, audit export, custom roles and air-gap must stay strictly in `ee/` to keep a reason to buy.
