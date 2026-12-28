# ADR-0014: OIDC and SAML sign-in in the AGPL core, configured per server

**Status:** Accepted · 2026-12-28 · Changes the SAML part of ADR-0004 and ADR-0005

## Context

ADR-0004 and ADR-0005 kept SAML in `ee/` "to keep a reason to buy", with OIDC free. Self-hosters expect to connect their
identity provider, and charging for SSO is a common complaint about other tools.

## Decision

- **OIDC and SAML 2.0 sign-in are free**, in the core. SCIM, audit export, custom roles and air-gap stay in `ee/`.
- **One OIDC and one SAML provider per server, from environment variables.** The operator is trusted, so there is no
  domain verification, no secrets in the database and no settings UI.
- Use `@better-auth/sso` (MIT), pinned to the Better Auth version. Its provider-registration API is open to any signed-in
  user, so an allowlist (`ssoGuard`) refuses every SSO endpoint but the ones we use. Its table is left out.
- **`SSO_DOMAINS` decides trust**, not the provider's `email_verified`. SSO creates accounts only for those domains, and
  links to an existing account only if that account's own email is verified too.
- SAML: signed assertions, timestamps and SHA-256 are required; replays and IdP-initiated sign-in are refused.

## Consequences

- \+ Works for Okta, Entra ID, Google Workspace, Keycloak and Authentik without a license key.
- \+ Workspaces can require OIDC or SAML through the existing "Restrict sign-in methods".
- − One less reason to buy. AGPL releases can't be taken back, so this is effectively permanent.
- − Several workspaces on one server share the same providers. Per-workspace providers (needed for cloud) still require
  domain claims, and come later.
- − The SAML response arrives as a cross-site POST, where browsers withhold our cookie. So it is tied to a request we
  issued (`InResponseTo`), but not to the browser that started it.
- `verification.id` became text: replay protection stores a hash there.

## Alternatives considered

- **OIDC only.** Simpler, and enough for most IdPs, but some companies mandate SAML.
- **A separate identity server** (Keycloak, Authentik) in front: breaks the two-container goal.
