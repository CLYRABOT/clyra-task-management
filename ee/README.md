# Clyra Enterprise (`ee/`)

Enterprise features (SAML, SCIM, audit export, custom roles, license verification) live here under the
Clyra Enterprise License, not the AGPL. See [ADR-0004](../docs/adr/0004-open-core-licensing.md).

Rules:

- Core code (`apps/`, `packages/`) never imports from `ee/`. Enterprise modules register capabilities at boot.
  This is enforced by `pnpm deps:check`.
- Empty during Phase 1.
