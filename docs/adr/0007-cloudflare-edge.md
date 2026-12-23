# ADR-0007: Cloudflare at the edge for cloud, optional for self-hosters

**Status:** Accepted · 2026-12-23

## Context

Clyra must run self-hosted, including air-gapped, so the product cannot depend on any one vendor. The Clyra cloud edition and website still benefit from a global edge network.

## Decision

**Clyra cloud and web properties use Cloudflare:**

- DNS, CDN for the SPA's static assets, TLS
- WAF, DDoS protection and rate limiting for the API and auth
- R2 for attachments (S3-compatible, no egress fees)
- Pages/Workers for the marketing site, docs, changelog and the installer script
- Turnstile on cloud signup
- Email Workers for inbound email-to-issue (later)
- AI Gateway for logging and limits on cloud AI calls (Phase 2)

**Self-hosters get optional, documented guides:** Cloudflare Tunnel (expose an instance without opening ports), Cloudflare Access (put Clyra behind SSO), and R2 as the S3 storage backend.

**Not used for the core:** Workers/Durable Objects/D1 for the API or sync engine. A Durable Object per workspace would fit the sync model well. But it would make cloud code differ from self-hosted code (breaking G4), and self-hosters can't run it.

## Consequences

- \+ Fast global first load and edge protection for cloud, at low cost.
- \+ The self-hosted product stays vendor-neutral.
- − The sync protocol needs a WebSocket keepalive (ping every 25 s) because proxied WebSockets close after about 100 s idle.
- − The core never relies on Cloudflare-only features; CI runs without Cloudflare.
