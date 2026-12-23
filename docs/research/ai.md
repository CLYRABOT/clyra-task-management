# AI in Project Management / Issue Tracking, and Commercially Offering Claude in a SaaS + Self-Hosted Product (as of Dec 2026)

Research date: 2026-12-23. All URLs were fetched or searched on that date unless noted otherwise. "Anthropic skill reference" means Anthropic's official Claude API reference bundled with Claude Code (pricing table cached 2026-11-03). Where it and the live pricing page differ, the live page is newer.

---

## 1. What AI features competitors shipped in 2025-2026, and what gets used vs. dismissed?

### Takeaway

Through 2026 the market moved from "AI summaries/writing" to **agents that act inside the tracker**: triage routing, duplicate detection, agent-drafted project updates, recurring automations, and coding agents that turn issues into PRs. Linear is the clear pace-setter (Linear Agent → Code Intelligence → Coding Sessions → Loops/Automations → Workbench/Linear Code/Review Agent). Every major vendor now meters AI with **credits**. Users praise grounded, workflow-embedded features (triage, duplicates, incident triage agents). They dismiss generic chat assistants that can't reliably operate the host tool.

### Cited Findings

**Linear**

- Product Intelligence launched Aug 2025 as a Technology Preview for Business/Enterprise and was later renamed Triage Intelligence. It "automates the time consuming assessment and routing steps required when triaging issues". Suggestions (team, assignee, labels, duplicates/relations) can be shown, hidden or auto-applied per property type. — [Linear changelog 2025-08-14](https://linear.app/changelog/2025-08-14-product-intelligence-technology-preview); [Triage Intelligence docs](https://linear.app/docs/triage-intelligence); [auto-apply triage suggestions 2025-09-19](https://linear.app/changelog/2025-09-19-auto-apply-triage-suggestions)
- Linear Agent entered public beta for all teams on 2026-03-24. Agent workflows can start automatically when issues enter triage. Automations are gated to Business/Enterprise. — [Introducing Linear Agent](https://linear.app/changelog/2026-03-24-introducing-linear-agent)
- Code Intelligence (2026-05-14) gives the agent controlled access to the codebase as shared product context. Coding Sessions (2026-06-11) lets the agent write code "with Claude Code and Codex", so a bug can go from triage to a reviewed fix without leaving Linear. Agent-assisted project updates followed on 2026-06-18. — [Code intelligence](https://linear.app/changelog/2026-05-14-code-intelligence); [Coding sessions](https://linear.app/changelog/2026-06-11-coding-sessions); [Agent-assisted project updates](https://linear.app/changelog/2026-06-18-agent-assisted-project-updates)
- Loops (2026-07-20) are recurring agent work on all plans, consuming AI credits. They gained triggers across projects/initiatives/cycles/issues (Sep 14), Slack/GitHub event triggers, shared templates and Auto/Low/Medium/High reasoning levels (Oct 22). They were renamed **Automations** on Dec 3, 2026, adding dry runs, run-history summaries and webhook triggers. — [Introducing Loops](https://linear.app/changelog/2026-07-20-introducing-loops); [Linear changelog](https://linear.app/changelog.md)
- Coding sessions on 2026-08-20 gained configurable environments, browser testing and before/after screenshots. Adaptive routing to faster models for simple tasks and open-weight (GLM) models were added on Sep 24. Realtime diffs came on Oct 8. — [Linear changelog](https://linear.app/changelog.md)
- On 2026-12-17 Linear launched Workbench (beta), which runs local and cloud agents in parallel. It also launched Linear Code (issues → pull requests) and Review Agent. Signals is in preview and Autopilot is "coming soon". — [Linear changelog](https://linear.app/changelog.md)
- MCP access can be limited to specific teams (Dec 3, 2026). A `list_customer_needs` MCP tool was added Oct 8, 2026. — [Linear changelog](https://linear.app/changelog.md)
- Priority Inbox shipped 2026-09-03. — [Priority inbox](https://linear.app/changelog/2026-09-03-priority-inbox)

**Atlassian (Jira / Rovo)**

- Rovo credits come with paid Jira/Confluence plans: 25 credits/user/month on Standard, 70 on Premium and 150 on Enterprise, pooled org-wide and reset monthly with no rollover. Quick Answers and basic agents are the cheapest tier. Advanced agents, Work mode, the Rovo CLI and the Jira Coding Agent are priced variably. — [Rovo pricing](https://www.atlassian.com/en/software/rovo/pricing); [How Rovo credits work](https://support.atlassian.com/rovo/docs/rovo-usage-limits/)
- The new credit pricing table applies to usage from Aug 31, 2026. Localized Atlassian pages (Japanese, Dutch) describe a flat 10 credits per agent request, which conflicts with the variable pricing above. — [How Rovo credits work](https://support.atlassian.com/organization-administration/docs/usage-limits-in-atlassian-intelligence/); [JA page](https://support.atlassian.com/ja/rovo/docs/rovo-usage-limits/)
- Rovo Dev has a separate credit system. A community thread cites 350 free credits/user with Jira, 2,000 on Rovo Dev Standard and $0.01 per extra credit. This is unverified. — [Atlassian Community](https://community.atlassian.com/forums/Rovo-questions/How-can-I-find-out-how-much-Rovo-will-cost-from-the-1st-March/qaq-p/3187868)
- Jira's duplicate detection surfaces potential duplicates before Create. — [Rovo AI features in Jira](https://support.atlassian.com/organization-administration/docs/atlassian-intelligence-features-in-jira-software)

**User sentiment (anecdotal)**

- Negative, on Rovo: one Atlassian forum user wrote: "It's like Atlassian Rovo can't work with Atlassian Jira… if I create a local agent with Claude code using MCP, I can do more things, and better than with the built-in Atlassian AI Tool." — [Atlassian Community](https://community.atlassian.com/forums/Rovo-questions/Does-anyone-else-feel-like-Rovo-is-just-A-not-AI/qaq-p/3215367)
- Negative: an admin's team spent two weeks building a "smart triage" agent and abandoned it because the logic broke every time permissions changed. — [Atlassian Community](https://community.atlassian.com/forums/Atlassian-AI-Rovo-discussions/Exploring-Atlassian-Rovo-AI-Experiences-Tips-and-Challenges/td-p/3213192)
- Positive: another admin uses two Rovo agents that "really help", one for initial incident triage and one at the ticket-review stage. — [Atlassian Community](https://community.atlassian.com/forums/Atlassian-AI-Rovo-discussions/Exploring-Atlassian-Rovo-AI-Experiences-Tips-and-Challenges/m-p/3213951)
- Another community post makes the general point that agent quality depends on data hygiene. — [Your Rovo Agent Is Only as Smart as Your Jira Data](https://community.atlassian.com/forums/Atlassian-AI-Rovo-discussions/Your-Rovo-Agent-Is-Only-as-Smart-as-Your-Jira-Data/td-p/3244284)

**Plane**

- Plane AI has a **personal allowance** per member (chat, page AI, description writing, natural-language PQL filters, duplicate checks, label suggestions, voice input) and a separate **workspace agent pool** (agent runs via mention, assignment, schedule or manual start; agent web search; memory updates). — [Plane AI credits docs](https://docs.plane.so/ai/plane-ai-credits)
- Plane Cloud lists 500 AI credits/seat/month. — [Plane pricing](https://plane.so/pricing.md)

**GitHub Copilot coding agent**

- Since 2025-07-10 the coding agent consumed one premium request per session. A session starts when you ask it to create a PR or change an existing PR. — [GitHub changelog](https://github.blog/changelog/2025-07-10-github-copilot-coding-agent-now-uses-one-premium-request-per-session/)
- All Copilot plans moved to usage-based billing on June 1, 2026. GitHub's stated reason was that a quick chat question and a multi-hour autonomous session should not cost the same. Coding agent runs also consume GitHub Actions minutes. — [GitHub changelog 2026-04-27](https://github.blog/changelog/2026/04/27/github-copilot-is-moving-to-usage-based-billing/); [Copilot premium requests docs](https://docs.github.com/en/billing/concepts/product-billing/github-copilot-premium-requests)

### Inferences

- Table stakes for an "AI-native Linear alternative" in 2027 are: triage suggestions (team/assignee/labels/priority) with per-property auto-apply, duplicate detection at create time, natural-language filters, AI-drafted project/cycle updates, and an MCP server. The differentiators are agent delegation, coding sessions/PR generation, and recurring automations.
- Rovo's complaints point to a design rule: an AI layer must use the same permissioned APIs as humans and be robust to permission changes. "Chat over your data" that can't reliably _act_ gets dismissed.
- Linear's choice to integrate external coding agents (Claude Code, Codex) instead of building only its own validates an "orchestrate, don't compete" strategy for a small team.

### Gaps

- No Hacker News/Reddit threads with quantitative usage data surfaced. Sentiment above is anecdotal from Atlassian forums.
- Not researched in depth because of the tool budget: ClickUp Brain, Notion AI, Asana AI Studio, GitLab Duo. No feature-level citations for these.
- No adoption metrics for any vendor's AI features (e.g., the share of triage suggestions accepted).

---

## 2. Agent-native workflows: coding agents picking up issues, MCP, agent protocols. What does a "first-class agent teammate" look like?

### Takeaway

The reference design is Linear's agent platform. Agents are installed as **app actors** (OAuth `actor=app`). Humans "assign" an agent, but the agent becomes the **delegate** and the human stays the assignee/owner. Each delegation or mention creates a visible **agent session** that streams activities (thoughts, actions, responses) and is driven by webhooks. For tool access, the MCP 2026-07-28 spec (now stateless, with hardened OAuth, a Tasks extension and multi-round-trip confirmations) is the standard way to expose a tracker to external agents. For editors, Zed's ACP is an example of an agent-client protocol.

### Cited Findings

- On Linear, agents "behave similar to other users in a workspace". They can be mentioned, delegated issues, comment and collaborate. Admins install and manage them. — [Linear developers: agents](https://linear.app/developers/agents)
- "Assigning an issue to your app now sets it as the `delegate`, not the `assignee`." Linear describes this as "humans maintain ownership while agents act on their behalf". Agents can't be project members or leads. — [Linear developers: agents](https://linear.app/developers/agents)
- Install uses OAuth2 with `actor=app`, which needs admin permission because it is workspace-scoped. `actor=app` integrations cannot also request `admin` scope. Opt-in scopes `app:assignable` and `app:mentionable` control delegation and mentions. — [Linear developers: agents](https://linear.app/developers/agents)
- Agent sessions are created automatically on mention or delegation. "Session state is visible to users, and updated automatically based on the agent's emitted activities." The agent should "Emit a `thought` activity within 10 seconds" to acknowledge. A `created` AgentSessionEvent webhook carries `agentSession` and a `promptContext` field. — [Linear developers: agents](https://linear.app/developers/agents)
- Linear's coding sessions run Claude Code and Codex. Linear integrated Cursor Origin sync and a Figma MCP server (Oct 22, 2026). — [Coding sessions](https://linear.app/changelog/2026-06-11-coding-sessions); [Linear changelog](https://linear.app/changelog.md)
- **MCP 2026-07-28**:
  - The `initialize` handshake and `Mcp-Session-Id` are retired. Each request carries version, client identity and capabilities in `_meta`. Any instance behind a round-robin load balancer can serve any request.
  - Servers needing state should return an explicit handle from a tool.
  - Gateways can meter or authorize per tool via the `Mcp-Method`/`Mcp-Name` headers.
  - List responses carry `ttlMs`/`cacheScope`.
  - — [MCP blog 2026-07-28](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- MCP 2026-07-28 auth:
  - Clients must validate `iss` (RFC 9207), and client credentials are bound to their issuer.
  - Dynamic Client Registration is deprecated in favor of Client ID Metadata Documents (CIMD).
  - OAuth Client Credentials and Enterprise-Managed Authorization are extensions.
  - — [MCP blog 2026-07-28](https://blog.modelcontextprotocol.io/posts/2026-07-28/); [MCP release candidate post](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/)
- MCP Tasks moved to the `io.modelcontextprotocol/tasks` extension (poll-based `tasks/get`, new `tasks/update`). This suits long operations like bulk imports. Multi Round-Trip Requests (`resultType: "input_required"`) replace server-initiated elicitation, so a tool can ask the user to confirm destructive actions. Sampling, Roots, Logging and HTTP+SSE are deprecated with a ≥12-month off-ramp. — [MCP blog 2026-07-28](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- MCP is now governed under the Linux Foundation's Agentic AI Foundation (AAIF). — [AAIF: MCP 2026-07-28 migration](https://aaif.io/blog/mcp-2026-07-28-whats-changing-and-how-to-migrate)
- Zed runs "any ACP compatible agent" (Claude Code, Codex, OpenCode, Factory, Cursor) inside the editor. — [Zed blog](https://zed.dev/blog/anthropic-subscription-changes)
- Anthropic offers three hosting options for building agents. The Claude Agent SDK is Claude Code as a library (built-in tools, hooks, subagents, MCP, permissions, sessions) on your own infra. Managed Agents is Anthropic-hosted, with sandboxes in Anthropic's cloud or a self-hosted sandbox. The Client SDK lets you write your own loop. — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)

### Inferences (proposed "first-class agent teammate" design for Clyra)

- **Identity:** agents are a distinct principal type (`kind = agent`) with their own OAuth app and scopes, never a shared human account. Every write gets audit attribution "Agent X on behalf of User Y".
- **Ownership:** copy delegate vs. assignee. The human remains accountable, and agents can't own projects.
- **Session model:** an `agent_session` entity per (issue, agent, trigger) with a typed activity stream (thought / action / elicitation-question / response / error), rendered inline on the issue timeline. Fast acknowledgement SLA (≤10 s, as in Linear). Webhooks out, REST/GraphQL plus MCP in.
- **Triggers:** delegation, @mention, triage entry, schedules and events. These are the equivalent of Linear Automations, with dry-run mode and per-automation spend caps.
- **Code loop:** link to the GitHub/GitLab PR, auto-transition status on PR open/merge, and let external agents (Claude Code, Codex, Cursor, Copilot) claim issues via MCP/API. Optionally host a cloud coding session using the Claude Agent SDK or Managed Agents.
- **MCP server:** build to 2026-07-28 from day one: stateless, CIMD-based OAuth, per-team scoping (Linear added this), MRTR confirmations for deletes and bulk edits, and Tasks for imports/exports.

### Gaps

- Agent-to-agent protocols (Google A2A and others) were not researched. I found no source on their adoption in PM tools.
- Not verified: Cursor background agents', Devin's and OpenAI Codex's issue-tracker integrations (beyond Linear's use of Codex).
- The full Linear activity-type schema (action/elicitation/response/error) wasn't on the fetched page.

---

## 3. Anthropic commercial usage: terms, Agent SDK licensing, model lineup, pricing, caching, batch, rate limits

### Takeaway

To offer Claude to customers, Clyra **must use the Anthropic API under the Commercial Terms** (directly, or through Bedrock, Vertex, Foundry or Claude Platform on AWS). The Commercial Terms explicitly allow powering products for your own end users. Consumer subscriptions (Pro/Max) cannot be pooled or shared to serve your customers. The Consumer Terms ban account sharing, reselling and automated access except via API key. The Agent SDK docs say third parties may not offer claude.ai login or subscription rate limits without approval. Pricing as of Dec 2026: Sonnet 5.5/5.6 at $2/$10, Opus 5.5/5.6 at $4/$20 and Haiku 5.5 at $0.10/$0.50 per MTok. Cache reads cost 0.05x on the newest Opus/Sonnet, and batch is 50% off.

### Cited Findings

**Consumer Terms** (effective Oct 8, 2025):

- "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else… You also may not make your Account available to anyone else." — [Consumer Terms §2](https://www.anthropic.com/legal/consumer-terms)
- Prohibited: using the Services "To develop any products or services that compete with our Services" or to "resell the Services." — [Consumer Terms §3](https://www.anthropic.com/legal/consumer-terms)
- Prohibited: "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it… to access the Services through automated or non-human means, whether through a bot, script, or otherwise." — [Consumer Terms §3](https://www.anthropic.com/legal/consumer-terms)
- The Consumer Terms do not literally say "personal use only" for Pro. They do say the Commercial Terms do not apply to "Claude.ai or Claude Pro use for individuals or entities." — [Consumer Terms §4](https://www.anthropic.com/legal/consumer-terms)

**Commercial Terms**:

- Customer may use the Services "to power products and services Customer makes available to its own customers and end users" (defined as "Users"). — [Commercial Terms A.1](https://www.anthropic.com/legal/commercial-terms)
- Restrictions: Customer may not "access the Services to build a competing product or service, including to train competing AI models" or "resell the Services except as expressly approved by Anthropic." — [Commercial Terms D.4](https://www.anthropic.com/legal/commercial-terms)
- "Customer and its Users may only use the Services in compliance with these Terms." Customer "must notify its Users" that Outputs may be inaccurate. "Customer is responsible for all activity under its account." — [Commercial Terms D.2/D.3/D.5](https://www.anthropic.com/legal/commercial-terms)
- Data: "Anthropic may not train models on Customer Content from Services". Customer keeps its Inputs and owns its Outputs. — [Commercial Terms B](https://www.anthropic.com/legal/commercial-terms)

**Agent SDK licensing and branding**:

- "Use of the Claude Agent SDK is governed by Anthropic's Commercial Terms of Service, including when you use it to power products and services that you make available to your own customers and end users…" — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods… instead." — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- Branding: "Claude Agent", "Claude" (within an Agents menu) or "{YourAgentName} Powered by Claude" are allowed. "Claude Code" naming and Claude Code-like visuals are not permitted. "Your product should maintain its own branding and not appear to be Claude Code or any Anthropic product." — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)

**Subscription-billing context (third-party tools)**:

- Anthropic announced it would split subscription billing from June 15, 2026. Third-party agent/SDK/ACP/`claude -p` usage would draw from a monthly "Agent SDK credit" ($20 Pro, $100 Max 5x, $200 Max 20x). On June 16 it said "the billing change… is not taking effect yet" and that it would give advance notice of a revised plan. — [Zed blog](https://zed.dev/blog/anthropic-subscription-changes)
- Raycast (Sep 10, 2026) lets users "connect your Claude or ChatGPT account" to paid plans. The post does not mention whether Anthropic approved this. — [Raycast blog](https://www.raycast.com/blog/changing-how-raycast-ai-is-priced.md)
- Linear's BYOK for cloud coding agents requires "an API key, not a ChatGPT or Claude subscription." — [Linear changelog Nov 12, 2026](https://linear.app/changelog.md)
- Max, Ultra and Team plans include monthly API credits that subscribers can claim. — [Anthropic pricing docs FAQ](https://platform.claude.com/docs/en/about-claude/pricing)

**Model lineup and API pricing per MTok** (live page, Dec 2026):

| Model                                    | Input | 5m cache write | 1h cache write | Cache hit | Output | Batch in/out |
| ---------------------------------------- | ----- | -------------- | -------------- | --------- | ------ | ------------ |
| Fable 5.2 (most capable widely released) | $8    | $10            | $16            | $0.20     | $40    | $4/$20       |
| Opus 5.6 / Opus 5.5                      | $4    | $5             | $8             | $0.20     | $20    | $2/$10       |
| Sonnet 5.6 / Sonnet 5.5                  | $2    | $2.50          | $4             | $0.10     | $10    | $1/$5        |
| Sonnet 5                                 | $2    | $2.50          | $4             | $0.20     | $10    | $1/$5        |
| Haiku 5.5 (≤100K prompt)                 | $0.10 | $0.125         | $0.20          | $0.01     | $0.50  | $0.05/$0.25  |
| Haiku 5.5 (>100K prompt)                 | $0.50 | $0.625         | $1             | $0.05     | $2.50  | $0.25/$1.25  |
| Haiku 4.5                                | $1    | $1.25          | $2             | $0.10     | $5     | $0.50/$2.50  |

— [Anthropic pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)

- Cache write costs 1.25x (5-minute) or 2x (1-hour). Cache reads cost 0.025x on Fable/Mythos 5.1-5.2, 0.05x on Opus/Sonnet 5.5-5.6 and 0.1x elsewhere. Cache multipliers stack with batch and data-residency modifiers. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- The Batch API gives 50% off input and output. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Claude 4.6+ models (except Haiku 5.5) get the full 1M context at standard per-token pricing. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Claude 4.7+ models use a newer tokenizer that produces about 30% more tokens for the same text. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- `inference_geo: "us"` costs 1.1x. Bedrock/Vertex regional endpoints carry a 10% premium over global. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Fast mode on Opus 5.5/5.6 costs $8/$40. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Server tools: web search costs $10 per 1,000 searches, and web fetch costs nothing beyond tokens. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Managed Agents bills tokens plus $0.08/session-hour of running time. Self-hosted Managed Agents pricing is through the account team. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- There is no free tier. The minimum credit purchase is $5. Volume discounts and enterprise custom rate limits are negotiated. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)

**Rate limits and spend caps**:

- Monthly spend caps: Start tier $500, Build $1,000, Scale $200,000. The Custom tier has no cap, by arrangement. Hitting the cap returns a 429 `enforced_spend_limit_reached` with no `retry-after`, and usage pauses until the 1st of the next month unless the tier is raised. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- Example limits for Opus 5.5/5.6 and Sonnet 5.5/5.6:

  | Tier  | RPM    | ITPM | OTPM |
  | ----- | ------ | ---- | ---- |
  | Start | 4,000  | 2M   | 400K |
  | Build | 10,000 | 5M   | 1M   |
  | Scale | 13,000 | 10M  | 2M   |

  Fable 5.2 limits are lower (Start: 500K ITPM). — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- "The API's default ITPM rate limits count only uncached input tokens". Cache reads don't count toward ITPM or ramp limits. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- Ramp limits throttle sharp usage increases (429 `ramp_limit_exceeded`). Batches are exempt. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- New orgs may start in an "Evaluation tier" below the standard limits. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- Per-workspace spend and rate limits can be set in the Console or via the Rate Limits API. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)

**Data retention**:

- Fable 5.2 requires 30-day data retention and is not available under zero data retention unless expressly authorized. Message Threads (beta) are not ZDR-eligible. — Anthropic skill reference (cached 2026-11-03); see [Anthropic docs](https://platform.claude.com/docs/en/about-claude/pricing) for the current model list

### Inferences

- **The founder's idea of "providing our Claude usage based on subscription" is legal only via the API.** Clyra buys API capacity under the Commercial Terms and includes a metered allowance in its own plans. Passing through or pooling a Claude Pro/Max subscription to serve customers would breach the Consumer Terms (account sharing, reselling, automated access). Offering "sign in with Claude" would need prior Anthropic approval under the Agent SDK note.
- "Resell" ambiguity: bundling AI features into a PM product falls under "power products and services… for end users" (A.1). Exposing raw Claude API access (an OpenAI-compatible proxy endpoint for customers) looks like reselling and needs express approval. Keep AI surfaced _through Clyra features_, not as a raw model endpoint.
- The default model mix for cost: Haiku 5.5 for classification, triage, labels and duplicate rerank (~$0.10/MTok in); Sonnet 5.5/5.6 for summaries, drafting and chat; Opus 5.5/5.6 for agents and coding sessions. Cache the system prompt plus workspace context (5-minute reads at 0.05x). Use Batch for nightly digests, backfills and re-embedding-adjacent tasks.
- Tier caps matter early. The Start tier's $500/month spend cap would block a growing SaaS. Plan to reach Scale/Custom quickly (deposit history, or a sales contact) and handle `enforced_spend_limit_reached` without outages.
- Required end-user notice: the product must tell users that AI outputs may be inaccurate (D.3).

### Gaps

- I did not fetch Anthropic's Usage Policy (AUP) or the Supported Regions page. Both bind end users via the Commercial Terms and should be reviewed.
- The current status of the revised Agent SDK subscription-credit plan after June 2026 was not confirmed from an Anthropic primary source (only Zed's summary).
- Bedrock/Vertex per-token prices for Claude were not fetched. They are partner-set.
- The exact ZDR application process and eligibility list were not fetched from a primary page.

---

## 4. Patterns for providing AI in subscription products (credits, overage, BYOK, multi-provider, local models)

### Takeaway

Industry convergence in 2026:

1. Included monthly **AI credits** per seat or plan (Atlassian, Plane, Raycast, Linear).
2. **Usage-based overage** at provider list price, sometimes with a markup: Linear 0%, Zed +10%. GitHub Copilot moved to usage-based billing in June 2026.
3. **BYOK** for power users, self-hosters and enterprise: Linear (API key only, not subscriptions), Plane self-hosted (own provider keys), Raycast (API key, custom provider, local model).
4. **Admin spend limits** at workspace, user and automation level.

### Cited Findings

- **Linear:**
  - Model usage is billed "at the provider's published rates with no markup". Sandbox runtime costs $0.25 per 20-minute block. Admins set daily, weekly or monthly spend limits (Aug 20, 2026).
  - A usage explorer breaks spend down by team, feature, user or loop, with limits at workspace, user or loop level (Oct 8).
  - BYOK for the cloud coding agent: "Your provider bills model usage, while sandbox runtime still uses Linear AI credits" (Nov 12).
  - — [Linear changelog](https://linear.app/changelog.md)
- **Plane:**
  - Two budgets: a personal allowance and a workspace agent pool, reset monthly at 00:00 UTC on the 1st.
  - Weekly cap of 35% of the monthly personal amount. Warnings at 80% and 90%. At 100% the crossing request completes and the next is refused.
  - Each agent requires a monthly cap (default 1,000 credits).
  - No self-serve top-up; customers upgrade plans instead.
  - **Self-hosted instances use your own provider keys, with allowances 20x Cloud's, no weekly limit by default and a 20,000-credit default agent cap.**
  - — [Plane AI credits docs](https://docs.plane.so/ai/plane-ai-credits)
- Third-party sources say Plane AI launched for commercial self-hosted editions in March 2026 with OpenAI or Anthropic keys, and that Plane's Community Edition is AGPL-3.0. Not verified on a primary dated page. — [Plane pricing teardown (dev.to)](https://dev.to/beton/plane-pricing-teardown-2026-7ca)
- **Atlassian:** credits are included per user per tier (25/70/150), pooled org-wide, with no rollover. — [Rovo pricing](https://www.atlassian.com/en/software/rovo/pricing)
- **Zed:** moved from prompt-based to token-based pricing. Hosted usage bills at API list price +10%, with $5 of tokens included. Zed also supports BYOK, Ollama local models and external ACP agents. — [Zed pricing blog](https://zed.dev/blog/pricing-change-llm-usage-is-now-token-based); [Zed pricing](https://zed.dev/pricing); [Zed blog](https://zed.dev/blog/anthropic-subscription-changes)
- **Raycast** (Sep 10, 2026) moved from rate-limited to usage-based credits at unchanged prices: Pro $10/500 credits, Pro+ $20/3,000, Max $50/7,500. API keys, custom providers and local models now require a paid plan, with model cost borne by the user. — [Raycast blog](https://www.raycast.com/blog/changing-how-raycast-ai-is-priced.md)
- **GitHub Copilot:** usage-based billing on all plans from June 1, 2026. — [GitHub changelog](https://github.blog/changelog/2026/04/27/github-copilot-is-moving-to-usage-based-billing/)
- **Linear multi-model:** open-weight (GLM) models and adaptive routing to faster models for simple tasks. — [Linear changelog](https://linear.app/changelog.md)

### Inferences (recommended Clyra model)

- **Cloud:** each paid seat includes a monthly AI credit allowance. Credits map to USD at provider list price, with the margin built into the seat price, not the tokens. Add an optional overage at cost (or ≤10% markup), behind admin spend limits per workspace, user, agent and automation, plus a usage explorer. Separate personal and agent pools so one runaway automation can't block humans (Plane's pattern). Require a cap on every agent and automation.
- **Self-hosted:** BYOK by default, with a provider abstraction covering Anthropic API, Bedrock, Vertex, Foundry, OpenAI-compatible endpoints and local models via Ollama/vLLM for air-gapped installs. Optionally offer a "Clyra AI Gateway" add-on, where self-hosted instances call Clyra Cloud's metered Claude proxy using Clyra's Commercial-Terms account. That counts as powering Clyra features, which the terms allow, but keep it feature-scoped, not a raw model API.
- Credit denominations should hide token complexity. Price features ("~1 credit per triage suggestion, ~N per agent run") and keep a model-routing layer (Haiku → Sonnet → Opus) to protect margins.
- Features must degrade gracefully when the local model is weaker or the provider has no embeddings endpoint. Feature flags per provider capability (tool use, embeddings, long context).

### Gaps

- Cursor's 2026 pricing came only from secondary sources. Notion AI, Sourcegraph Cody/Amp and GitLab Duo Self-Hosted model support (which LLM backends and air-gapped options) were not researched.
- Not found: Plane's exact per-plan cloud allowance numbers and per-action credit costs.

---

## 5. Technical architecture for AI in a PM tool

### Takeaway

A pragmatic stack: Postgres + **pgvector** embeddings on issues, comments and docs for duplicate detection and semantic search (hybrid with full-text). RAG over permission-filtered results. A **background job queue** for embeddings, triage and digests, using the Batch API where latency allows. A **metering/quota service** in front of all model calls, aligned to Anthropic's per-workspace limits. Strict **prompt-injection defenses**, because agents read untrusted issue text written by customers and external reporters.

### Cited Findings

- Cache reads don't count toward ITPM, so caching stable system and workspace context raises effective throughput (e.g., 2M ITPM at 80% hit rate ≈ 10M total input tokens/minute). — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- Workspace-level spend and rate limits plus the Rate Limits API allow per-tenant isolation inside one Anthropic org. The `anthropic-workspace-id` response header identifies which workspace was billed. — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits)
- The Batch API is 50% off and has its own rate limits, not subject to ramp limits (Start: 200K queued batch requests). — [Rate limits docs](https://platform.claude.com/docs/en/api/rate-limits); [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- Haiku 5.5 at $0.10/$0.50 per MTok (≤100K prompt) makes per-event classification (labels, priority, team routing, duplicate rerank) cheap. — [Pricing docs](https://platform.claude.com/docs/en/about-claude/pricing)
- MCP 2026-07-28 gives per-tool gateway metering via headers and MRTR confirmations for destructive tool calls. — [MCP blog](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- A Rovo team's triage agent broke whenever permissions changed. — [Atlassian Community](https://community.atlassian.com/forums/Atlassian-AI-Rovo-discussions/Exploring-Atlassian-Rovo-AI-Experiences-Tips-and-Challenges/td-p/3213192)
- Commercial Terms: Anthropic does not train on Customer Content. — [Commercial Terms B](https://www.anthropic.com/legal/commercial-terms)
- Anthropic's API supports mid-conversation `role: "system"` messages, described as "the prompt-injection-safe operator channel". It also supports structured outputs and `strict: true` tool schemas. — Anthropic skill reference (cached 2026-11-03)

### Inferences (architecture recommendations)

- **Embeddings:** Anthropic doesn't sell a first-party embeddings endpoint (from my knowledge; verify). Plan for a pluggable embedding provider (e.g., Voyage, OpenAI or local bge/nomic via Ollama for self-hosted), stored in pgvector with HNSW indexes. Pair this with Postgres FTS for hybrid ranking. Duplicate detection flow: embed at draft time → top-k candidates → Haiku rerank/explain → suggest a "related/duplicate" relation.
- **Permissions-first RAG:** filter retrieval by the requesting principal's ACL _before_ sending anything to the model. Agents run with their own scoped principal, never with admin rights.
- **Jobs:** an outbox → queue pattern (e.g., Postgres-backed queue or Redis/BullMQ). Idempotent AI jobs with retries that recognize the Anthropic 429 codes (`rate_limit`, `ramp_limit_exceeded`, `enforced_spend_limit_reached`). Nightly digests and backfills go through the Batch API.
- **Cost controls:** an internal ledger per call (workspace, user, agent, feature, model, cached/uncached tokens, USD). Check quotas before each call. Enforce per-agent and per-automation caps. Route models by task. Use prompt caching with stable prefixes (tools → system → workspace context) and volatile content last.
- **Prompt injection:** treat all issue, comment, email-intake and web content as untrusted data. Keep operator instructions in system and mid-conversation system messages, never concatenated with user text. Give agents least-privilege tool allowlists. Require human confirmation (MCP MRTR / UI approval) for destructive or external actions (delete, bulk edit, sending email/Slack, merging PRs). Restrict outbound network and secrets in coding sandboxes. Log every agent action to an audit trail.
- **Privacy:** offer data-residency (`inference_geo: "us"`, 1.1x) and pursue a ZDR arrangement for enterprise. Avoid ZDR-ineligible features (Message Threads, Fable 5.2) for ZDR tenants. Self-hosted plus local models covers air-gapped buyers.

### Gaps

- No primary-source fetch on Anthropic's prompt-injection guidance, Anthropic embeddings availability, or Voyage AI pricing. The embeddings recommendation is based on prior knowledge and needs verification.
- No published architecture write-ups from Linear or Plane on their AI internals (embedding models, vector stores) were found in this pass.
- pgvector performance benchmarks at tracker scale (millions of issues) were not researched.
