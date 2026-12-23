# ADR-0006: Claude via the Anthropic API, a provider abstraction, a credits ledger and BYOK

**Status:** Accepted, scheduled for Phase 2 (not in the MVP) · 2026-12-23

## Context

The founder wants Claude usage included in Clyra subscriptions.

- Anthropic's **Consumer Terms** (Claude Pro/Max) forbid sharing, reselling and automated access. Subscriptions cannot be shared with Clyra customers.
- The **Commercial Terms** allow using the API "to power products and services Customer makes available to its own customers and end users". They forbid reselling the Services unless Anthropic approves.
- Offering claude.ai login or rate limits inside a third-party product needs prior Anthropic approval.
- Agent runs cost dollars, not cents, and Anthropic API tiers have monthly spend caps that pause usage when hit.

## Decision

- **Cloud:** Clyra holds an Anthropic API account (Commercial Terms). Plans include monthly AI credits, and Claude is exposed **only through Clyra features**, never as a raw model or proxy endpoint. Outputs are labelled as AI-generated, with an accuracy disclaimer.
- **Self-hosted:** BYOK by default: Anthropic API key, Bedrock, Vertex, any OpenAI-compatible endpoint, or local Ollama/vLLM for air-gapped. Optionally, the Clyra AI Gateway gives feature-scoped included credits, authenticated by license key.
- Every call goes through the **AI router → ledger → provider adapter**:
  - quota reserve and settle
  - personal and agent pools
  - mandatory caps on agents and automations
  - kill switches
- Model routing by task tier (small, mid, large), with prompt caching and the Batch API for offline work.
- Branding: "Powered by Claude" is allowed. Clyra will not use "Claude Code" naming.

## Consequences

- \+ Legally clean, and the ledger turns cost governance into a selling point for admins.
- − We carry model cost risk on cloud; pricing must hold margin (validate with design partners).
- − Feature quality varies with BYOK models. Features declare required capabilities and hide when a provider lacks them.
- Action: legal review of Anthropic's Usage Policy and Supported Regions before the paid launch.
