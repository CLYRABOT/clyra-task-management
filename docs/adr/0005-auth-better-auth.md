# ADR-0005: Better Auth for authentication

**Status:** Accepted · 2026-12-23 · SAML moved to the core by [ADR-0014](0014-sso-in-core.md)

## Context

We need email/password, magic links, social login and OIDC now; SAML, SCIM and enforced SSO for enterprise later; and an OAuth 2.1 provider for agents, MCP and third-party apps. A separate identity server (Keycloak) breaks the two-container goal.

## Decision

Use **Better Auth** (TypeScript library, our Postgres):

- Core: email/password, magic link, Google/GitHub, generic OIDC, organization plugin mapped to workspaces, OAuth provider for API, MCP and agents.
- `ee/`: `@better-auth/sso` (SAML 2.0 + per-org OIDC, domain verification) and `@better-auth/scim`.
- Authorization stays in our own `packages/policy`. Better Auth answers "who is this", never "what can they do".

## Consequences

- \+ No extra service; all tables live in our DB and backups.
- − SCIM deprovisioning alone doesn't block re-login. Pair SCIM with the SSO resolve-user hook and our own `member.status` check.
- − Pin versions; the docs span 1.6–1.8 and the APIs differ.
