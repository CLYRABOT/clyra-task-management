# Linear (linear.app): product, domain model, architecture, pricing, AI, sentiment (as of Dec 2026)

Research date: 2026-12-23. Sources are dated where possible. Third-party aggregators (releases.sh, spyingbee etc.) are marked as such.

## 1. Feature set today

### Takeaway

Linear is no longer only an issue tracker. Its core (issues, projects, cycles, initiatives, triage, views, integrations) is unchanged. On top of it, Linear spent 2026 building an "agent platform": Linear Agent, a cloud coding agent, Diffs and code review, Loops/Automations, Releases, Documents and customer Signals. The December 2026 "Orbit" launch moved it toward an end-to-end "feedback → plan → code → review" system.

### Cited Findings

**Core features available on every plan (pricing page, Dec 2026):** issues, projects, cycles, initiatives, documents, customer requests, API and webhooks, import/export, Triage, Pulse, Issue sync, Review queue, Progress reports, admin roles, integrations — [Linear Pricing](https://linear.app/pricing)

- Business-and-up features: Issue SLAs, triage responsibility and triage rules, Triage Intelligence, Insights, Linear Asks, support integrations (Zendesk, Intercom), private teams, guest accounts, Slack intake, email intake, team owners, advanced authentication — [Linear Pricing](https://linear.app/pricing)
- Enterprise-only features: Dashboards, web forms, multiple Slack workspaces and private Slack channels, SAML, SCIM, audit log, IP restrictions, domain claiming, HIPAA, granular admin controls and "advanced org modeling", Salesforce (add-on), Microsoft Teams across multiple tenants — [Linear Pricing](https://linear.app/pricing)
- Releases: release planning launched Apr 30, 2026, with pipeline limits per plan (15 on Business, unlimited on Enterprise) — [Linear changelog: Releases](https://linear.app/changelog/2026-04-30-releases); [Pricing](https://linear.app/pricing)
- Sub-teams: multi-level sub-teams shipped Apr 9, 2026 per an aggregator. The pricing page allows 1 level on Business and 5 on Enterprise — [spyingbee aggregator](https://spyingbee.com/updates/linear/2026); [Pricing](https://linear.app/pricing)
- Sep 24, 2026: teams can define their own labels and statuses, set a lead team on projects, trigger loops when team membership changes, and use durable IDs for projects and initiatives — [releases.sh (aggregator)](https://releases.sh/linear)
- Oct 8, 2026: stacked PRs in Diffs, with review, CI and merge status. Also an AI credit usage explorer that breaks spend down by team, feature, user or loop, plus spend limits. Guided Reviews became available on Basic — [releases.sh](https://releases.sh/linear)
- Oct 22, 2026: Loops (recurring agent work, launched in July 2026) gained Slack and GitHub event triggers, shareable templates and configurable reasoning levels. Linear Agent can read and update Figma designs through the Figma MCP — [releases.sh](https://releases.sh/linear); [aggregator summary](https://spyingbee.com/updates/linear/2026)
- Nov 5, 2026: Diffs review on iOS and Android (Guided Reviews, preview links, merging from the phone). GraphQL rate limits now return HTTP 429 — [releases.sh](https://releases.sh/linear)
- Dec 3, 2026: Documents (proposals, specs, technical decisions), dry runs for automations, and MCP connections scoped to specific teams — [releases.sh](https://releases.sh/linear)
- Dec 10–17, 2026 "Orbit" launch: Workbench (local and cloud coding agents in parallel), Linear Code / cloud coding agent (issue → tested PR), Review Agent (reviews PRs against the original issue), Guides (chaptered explanations of a PR), Signals (customer feedback clustering, preview), Project and Triage Autopilot (coming soon), and external sharing for Documents — [SD Times, Dec 10 2026](https://sdtimes.com/ai-agents/linear-unveils-ai-agent-platform-linking-customer-feedback-to-code-review/); [releases.sh](https://releases.sh/linear)
- Linear Mobile ships frequently (iOS/Android releases 1.102 to 1.113 between Oct and Dec 2026) — [releases.sh](https://releases.sh/linear)
- Integrations confirmed in sources: GitHub, Slack, Microsoft Teams, Figma (MCP), Zendesk, Intercom, Salesforce, Sentry (Seer agent), Cursor (PR sync for "Cursor Origin" repos) — [Pricing](https://linear.app/pricing); [Linear agents page](https://linear.app/agents.md); [releases.sh](https://releases.sh/linear)

### Inferences

- The baseline a credible alternative must match: issues, sub-issues, relations, projects with milestones, cycles, initiatives, triage, custom views, inbox, keyboard and command palette, GitHub/Slack integrations, API and webhooks. Linear's current frontier is agent-native workflows: agents as assignees, code review and PR linkage, and automations.
- Linear charges more for enterprise governance (SAML, SCIM, audit log, IP restrictions, HIPAA). A self-hostable product that bundles these more cheaply has a clear opening.

### Gaps

- I did not check the per-feature docs for templates, recurring issues, SLA configuration details, Insights chart types or the exact command-palette and keyboard set. Many 2026 changelog dates come from aggregators, and they disagree slightly (for example, the Priority inbox tab is dated Sep 3, 14 or 22 depending on the source).

## 2. Domain model

### Takeaway

Workspace → Teams (optionally nested sub-teams) → Issues. Each issue belongs to exactly one team and follows that team's ordered workflow statuses. Cycles, triage, labels and workflows are per team. Projects group issues toward an outcome and have milestones. Initiatives group projects and can nest. Views are saved, read-only lenses on the same work.

### Cited Findings

- A workspace is the top container with a unique URL (linear.app/<name>), and a user can belong to several workspaces — [Linear Docs: Conceptual model](https://linear.app/docs/conceptual-model)
- Teams are the primary unit. Each team owns its workflow, triage process, cycles, labels, conventions and issues. Sub-teams can inherit workflow, cycles or labels — [Conceptual model](https://linear.app/docs/conceptual-model)
- A workflow is "a group of ordered issue statuses defined per-team". An issue belongs to one team and moves through that team's workflow — [Conceptual model](https://linear.app/docs/conceptual-model)
- Cycles are a team's repeating planning period: a start date plus a duration, repeating every N weeks — [Conceptual model](https://linear.app/docs/conceptual-model)
- Project milestones are scoped to a single project. Initiatives group projects and can have parent and sub-initiatives — [Conceptual model](https://linear.app/docs/conceptual-model)
- API: creating an issue requires `title` and `teamId`. Without a `stateId`, the issue goes to the team's first Backlog state, or to Triage if triage is enabled. Templates can be applied with `useDefaultTemplate` or `templateId`. Archived entities are excluded unless `includeArchived: true` is passed — [Linear GraphQL docs](https://linear.app/developers/graphql)
- "Lead team on projects" (Sep 2026) suggests projects can involve several teams, with one designated lead — [releases.sh](https://releases.sh/linear)
- Agents are workspace members. When an issue is delegated to an agent, the human stays primary assignee and the agent becomes a contributor ("Delegate issues, but not accountability") — [Linear agents page](https://linear.app/agents.md)
- Sync-level entities seen in the client (reverse-engineered): models with decorators for Property, Reference, OneToMany and so on. Access is partitioned into "sync groups" keyed by user ID, team IDs and role IDs — [wzhudev/reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

### Inferences

- For Clyra's schema, a plausible model is: Organization, Team (with parent_team_id), WorkflowState (team_id, type enum, position), Issue (team_id, number, giving identifiers like `KEY-123`; parent_id for sub-issues), IssueRelation, Label/LabelGroup (workspace- or team-scoped), Cycle (team_id), Project (many-to-many with teams, plus a lead team), ProjectMilestone, Initiative (parent_id), CustomView (a serialized filter), Document, CustomerRequest/Customer, User/Guest/Agent (membership with a role).

### Gaps

- Not verified from a source in this session; these are known from the public schema and prior knowledge and should be checked against the introspection schema at api.linear.app/graphql:
  - WorkflowState.type values: triage, backlog, unstarted, started, completed, canceled
  - priority 0–4: none, urgent, high, medium, low
  - IssueRelation types: blocks, duplicate, related (plus similar)
  - team estimate scales: exponential, fibonacci, linear, t-shirt
  - identifier format TEAMKEY-number
  - label groups
  - project statuses
- Guest and role permission details were not fetched.

## 3. Sync engine and backend stack

### Takeaway

Linear is local-first. Its client keeps an in-memory MobX object graph that is persisted to IndexedDB. Changes are optimistic local transactions, batched into GraphQL mutations. The server, which is authoritative, assigns each change a monotonically increasing sync ID and broadcasts "delta packets" of SyncActions over WebSocket. Clients catch up from their `lastSyncId`. The backend is all Node.js/TypeScript on GCP: Cloud SQL Postgres, Memorystore Redis as event bus and cache, and Kubernetes. Since 2026, turbopuffer indexes the sync log.

### Cited Findings

**Client model layer (reverse-engineered):**

- A ModelRegistry plus decorators (`ClientModel`, `Property`, `Reference`, `OneToMany`). A schema hash detects when IndexedDB needs migrating.
- Load strategies are instant, lazy, partial, explicitlyRequested and local.
- Properties are wrapped in MobX observable boxes. Setters record `modifiedProperties`, which become transactions.

Source: [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

**IndexedDB layout:** a `linear_databases` metadata DB, plus one DB per user/workspace with one store per model. A `_meta` store holds `lastSyncId`, `firstSyncId`, `backendDatabaseVersion` and `subscribedSyncGroups`. A `__transactions` store holds unsent transactions, and partial-index stores exist for lazily loaded models — [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

**Bootstrapping:**

- Full bootstrap calls `/sync/bootstrap?type=full`, which returns newline-delimited JSON. The last line is metadata (`lastSyncId`, `subscribedSyncGroups`, `databaseVersion`).
- Partial bootstrap is scoped by syncGroups.
- Responses showed `"method":"mongo"`, which suggests a MongoDB cache, and requests carried CDN caching flags. Linear later split the bootstrap into several cacheable requests.
- Lazy collections hydrate through `/sync/batch` with request deduplication.

Source: [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

**Transactions:**

- Types are create, update, delete, archive and unarchive.
- A TransactionQueue holds created, queued, executing and persisted transactions. Transactions created in the same microtask are batched into one GraphQL mutation with aliases, and each mutation returns a `lastSyncId`.
- Local IndexedDB model tables are written only after server confirmation. Before that, only in-memory state changes.
- Rejected transactions roll back. Unsent transactions survive restarts (offline support), with a caveat that non-idempotent operations can be replayed.
- Client-generated UUIDs are used for model IDs.

Source: [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

**Delta packets:**

- A SyncAction has {id (syncId), modelName, modelId, action, data}. Action codes: I(nsert), U(pdate), A(rchive), D(elete), C(overing), G/S (sync-group change), V (unarchive).
- On connect, the WebSocket handshake returns `lastSyncId` and the user's sync groups, and the client fetches any packets it missed.
- Conflicts are resolved by server total ordering (effectively last-writer-wins per field), with pending local transactions rebased on top.

Source: [reverse-linear-sync-engine](https://github.com/wzhudev/reverse-linear-sync-engine)

**Sync log at scale (Linear engineering, Aug 18, 2026):**

- Each workspace has an immutable, append-only, ordered sync action log, sitting above the Postgres WAL and described in client terms.
- The largest workspaces produce about 1M sync actions per day, and the data totals more than 20 TB.
- The Postgres read path (ID-range scans plus array-overlap filters) had poor tail latency. GIN indexes were rejected because of write cost.
- New design: a custom CDC from a Postgres publication into turbopuffer inverted indexes (posting lists per sync group and subscription), with one namespace per workspace and about 1s p50 replication lag.
- Postgres serves the head of the log and the full payloads ("late enrichment"), with fallback to Postgres. Both paths ran in shadow mode before rollout.

Source: [Rebuilding Linear's delta sync read path](https://linear.app/blog/rebuilding-delta-sync-read-path)

**Infra (Google Cloud case study, Jan 17, 2024):**

- "Fully NodeJS and TypeScript". Cloud SQL for PostgreSQL is the primary DB, with pgvector in a separate DB for similarity search using OpenAI ada embeddings. The issues table was partitioned into 300 segments for vector indexing.
- Memorystore for Redis is the event bus and cache.
- Services: public and private synchronized WebSocket servers, public and private GraphQL APIs, and task runners. Each is an independently scalable Kubernetes workload. Data is in the tens of TB.

Source: [Google Cloud blog](https://cloud.google.com/blog/products/databases/product-workflow-tool-linear-uses-google-cloud-databases)

**Talks:** Tuomas Artman, "Scaling the Linear Sync Engine" (posted June 29, 2023), a sequel to an earlier React Helsinki talk. The post page has no technical text; the detail is in the video — [Linear blog](https://linear.app/blog/scaling-the-linear-sync-engine)

### Inferences

- Linear's design is server-authoritative with a total order and LWW, not CRDTs (rich-text descriptions are a separate question). That is much simpler to self-host. One Postgres with a `sync_actions` table plus a WebSocket fan-out (Redis or Postgres LISTEN/NOTIFY) covers small and medium installs.
- Clyra's key design choices to copy: client UUIDs, a per-workspace ordered sync log, sync groups for access-filtered deltas, NDJSON bootstrap plus lazy partial hydration, a persisted offline transaction queue.
- Teams wanting this off the shelf can evaluate open-source engines (Zero/Rocicorp, ElectricSQL, PowerSync, Replicache) instead of building their own.

### Gaps

- How Linear handles collaborative rich text in descriptions and documents (likely ProseMirror/Yjs-style) was not confirmed. Whether the Mongo cache is still used was not confirmed. Exact GCP regions and data-residency options were not found.

## 4. Pricing, limits and self-hosting

### Takeaway

Free ($0), Basic ($10/user/mo billed yearly), Business ($16/user/mo billed yearly), Enterprise (custom, annual only). AI agent chat is included on all plans. Heavy compute (cloud coding agent, BYOK, automations, code intelligence) is usage-based through AI credits. No self-hosted or on-prem option appears anywhere.

### Cited Findings

- Free: unlimited members, 250 issues, 2 teams, 10 MB uploads. Basic: unlimited issues, 5 teams. Business and Enterprise: unlimited teams. API rate limits are 2× standard on Business and 5× on Enterprise — [Linear Pricing](https://linear.app/pricing)
- SSO: Google on every plan. SAML, SCIM and audit log are Enterprise-only. Guests and private teams are Business and up — [Pricing](https://linear.app/pricing)
- Agent platform, MCP access and Linear Agent are on all plans. Cloud coding agent, BYOK and Automations are usage-based on all plans. Code intelligence is usage-based on Business and up — [Pricing](https://linear.app/pricing)
- Coding-agent BYOK (Nov 12, 2026) supports OpenAI, Anthropic, AWS Bedrock, Azure OpenAI, OpenRouter and compatible gateways — [releases.sh](https://releases.sh/linear)
- Admin AI credit usage explorer and workspace spend limits shipped Oct 8, 2026 — [releases.sh](https://releases.sh/linear)
- The pricing page shows only cloud tiers, with no self-host or on-prem tier. Reviews and comparisons keep naming Plane and OpenProject as the self-hosted alternatives — [Pricing](https://linear.app/pricing); [Digital Project Manager: Linear alternatives](https://thedigitalprojectmanager.com/tools/best-linear-alternatives/)

### Inferences

- Linear's model is seat price plus AI credits. Clyra's planned approach (self-host plus metered Claude usage tied to a subscription) mirrors Linear's BYOK and credits split. Offering BYOK by default is table stakes.

### Gaps

- Monthly-billed prices are not shown on the pricing page (historically about $10 and $14 annual, or $12 and $16 monthly; these may have changed). AI credit unit prices were not found. Data residency is not stated.

## 5. AI features and timeline

### Takeaway

2023–24: embeddings-based similar issues and duplicate detection. Aug 2025: Product Intelligence, later renamed Triage Intelligence. 2025: agent platform, with agents as workspace members and an MCP server. Mar 2026: Linear Agent. 2026: Loops, Code Intelligence, cloud coding agent, Diffs, Review Agent. Dec 2026: Workbench, Signals, Autopilot.

### Cited Findings

- Duplicate suggestions on issue creation and related bugs in Zendesk, powered by pgvector and OpenAI ada embeddings (described Jan 2024) — [Google Cloud blog](https://cloud.google.com/blog/products/databases/product-workflow-tool-linear-uses-google-cloud-databases)
- Product Intelligence technology preview, Aug 14, 2025 (Business and Enterprise). It automates triage intake and was later named Triage Intelligence, which uses LLMs to infer issue properties and relationships. Auto-apply of triage suggestions followed on Sep 19, 2025 — [Changelog 2025-08-14](https://linear.app/changelog/2025-08-14-product-intelligence-technology-preview); [Triage Intelligence docs](https://linear.app/docs/triage-intelligence); [How we built triage intelligence](https://linear.app/blog/how-we-built-triage-intelligence)
- Linear Agent, Mar 24, 2026: chat via Cmd/Ctrl+J, @Linear mentions, Slack and Teams. It can save reusable "Skills", run automations when issues enter triage, and Code Intelligence was "coming soon". It was in free public beta at the time, powered by unnamed "frontier language models" — [Introducing Linear Agent](https://linear.app/changelog/2026-03-24-introducing-linear-agent)
- Linear Agent gained MCP client support on Apr 23, 2026, letting it connect to external tools — [Changelog](https://linear.app/changelog/2026-04-23-linear-agent-mcp-support)
- Official MCP server at https://mcp.linear.app/mcp (read and change issues, projects, documents), plus an llms.txt docs index — [Linear agents page](https://linear.app/agents.md)
- Partner agents listed: Cursor, OpenAI Codex, Devin, Sentry Seer, ChatPRD, Oz by Warp, Factory, Tembo. Agents can be assigned, added to projects and @mentioned — [Linear agents page](https://linear.app/agents.md)
- Coding agents are installed in more than 75% of Linear's enterprise workspaces — [linear.app/next](https://linear.app/next)
- Coding agent changes (Sep–Nov 2026): adaptive routing to faster models, open-weight models (GLM) and Claude Fable 5.2 as a session model — [releases.sh](https://releases.sh/linear)
- Orbit (Dec 2026): Signals, Workbench, cloud coding agent, Project and Triage Autopilot, Review Agent, Guides. CEO Karri Saarinen: "Writing code is becoming the easy part." — [SD Times](https://sdtimes.com/ai-agents/linear-unveils-ai-agent-platform-linking-customer-feedback-to-code-review/)

### Inferences

- AI is Linear's main 2026 differentiator and its monetization lever (credits). Clyra needs an agent-assignee protocol (agent sessions and activities), an MCP server, and triage and duplicate detection from day one or soon after. Self-hosters will want pgvector and pluggable model providers.

### Gaps

- The exact launch date and name of "Linear for Agents" (believed May 2025), and the agent session/activity API spec (`actor=app` OAuth), were not confirmed in this session. Linear's own "AI summaries" launch dates were not found.

## 6. User sentiment

### Takeaway

Users consistently praise speed, polish and keyboard-first UX. Complaints center on rigidity: limited customization and custom fields, weak views, reporting and dashboards, and a learning curve for non-engineering teams. Enterprise and governance features sit behind expensive tiers, and there is no self-hosting. Most of the available criticism comes from competitor blogs, so its weight is limited.

### Cited Findings

- G2 reviewers praise speed and keyboard shortcuts. One cites the learning curve; another wants more custom-dashboard options — [G2 Linear reviews](https://g2.com/products/linear); [G2 review](https://www.g2.com/products/linear/reviews/linear-review-11207982)
- Competitor-authored roundups say Linear becomes rigid for cross-functional and non-engineering work, with custom fields, workflow states and views more constrained than Jira or Monday — [ONES blog (competitor)](https://ones.com/blog/linear-vs-jira-reddit-8-honest-takes-from-real-dev-teams/); [Digital Project Manager](https://thedigitalprojectmanager.com/tools/best-linear-alternatives/)
- HN (late 2026, a "Show HN" for a Linear alternative built for Claude Code): "I don't think Linear's opinionated design works well for views or reporting." Another commenter suggests exposing MCP building blocks for DIY reporting — [HN thread](https://news.ycombinator.com/item?id=50808152)
- Plane is repeatedly cited as the self-hosted alternative (free self-hosted, about $8/user/mo cloud, per a vendor review) — [Digital Project Manager](https://thedigitalprojectmanager.com/tools/best-linear-alternatives/)
- Gating: Insights and SLAs need Business, and Dashboards, SAML, SCIM and audit log need Enterprise — [Pricing](https://linear.app/pricing)

### Inferences

- Clyra's positioning: Linear-level speed and UX, plus self-hosting, flexible custom fields, better reporting and dashboards, and enterprise auth (SAML, SCIM, audit) on lower tiers. AI should run on the customer's own keys.

### Gaps

- I did not reach actual Reddit threads in this session. Sentiment evidence is thin and partly competitor-authored, and needs a dedicated Reddit and HN pass. I did not get G2 aggregate scores.

## 7. Company facts

### Takeaway

Founded in 2019 (Karri Saarinen, CEO, plus co-founders). Profitable and remote. Raised an $82M Series C at a $1.25B valuation in June 2025, and was valued at $2.5B by Dec 2026 after passing $100M ARR earlier in 2026. Serves more than 50,000 organizations.

### Cited Findings

- Series C: $82M led by Accel at a $1.25B valuation (Jun 10, 2025), with Sequoia and 01A continuing. The company "operates profitably and remotely" and had more than 15,000 customers then (OpenAI, CashApp, Ramp, Scale AI, Boom) — [Linear: Building our way](https://linear.app/now/building-our-way); [TechCrunch](https://techcrunch.com/2025/06/10/atlassian-rival-linear-raises-82m-at-1-25b-valuation/)
- Total raised is about $134M — [CB Insights](https://www.cbinsights.com/company/linear-1/financials); [Forge](https://forgeglobal.com/linear_ipo)
- A $2.5B valuation through a $99M employee secondary or tender offer (Dealroom, undated) — [Dealroom](https://dealroom.co/news/147084-linear-doubles-valuation-to-2-5b-defying-the-saas-is-dead-narrative/)
- Dec 2026: founded 2019, more than 50,000 organizations (OpenAI, Salesforce, Figma, Yahoo), valued at $2.5B, passed $100M ARR earlier in 2026 — [SD Times](https://sdtimes.com/ai-agents/linear-unveils-ai-agent-platform-linking-customer-feedback-to-code-review/)

### Inferences

- Linear is well funded and moving fast on AI. Competing feature-for-feature on cloud is hard; self-hosting, data sovereignty and pricing are the realistic wedges.

### Gaps

- Co-founders Tuomas Artman and Jori Lallo are known from prior knowledge and not re-verified here. Headcount was not found. The date of the $2.5B round is uncertain.
