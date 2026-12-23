# Plane (plane.so / makeplane/plane): competitor deep-dive for Clyra

Research date: 2026-12-23. Repo metadata was pulled live from the GitHub API that day. Vendor claims are marked as vendor claims.

## 1. Feature set

### Takeaway

Plane covers almost all of Linear's surface (work items, cycles, modules, pages/wiki, views, intake, estimates, initiatives, teamspaces, work item types, custom properties, time tracking, dashboards, importers, integrations, API, mobile). A large share of it sits behind paid tiers. The free tier and the Community Edition (CE) get only the "core PM" subset.

### Cited Findings

- README core features: Work Items (rich text editor, file uploads, sub-properties, relations), Cycles (sprints with burn-down charts), Modules (sub-units of a project), Views (saved, shareable filters), Pages (docs with AI that can be converted into work items), Analytics. Positioned as an alternative to "Jira, Linear, Monday, and ClickUp". — [GitHub README](https://github.com/makeplane/plane)
- **Free tier** has projects, work items, cycles, modules, pages, basic estimates, basic views, in-app intake, Power K (command palette), basic roles, limited guests, and importers for Jira, Linear, Asana, ClickUp and CSV. — [Plane pricing](https://plane.so/pricing)
- **Pro** adds work item types, project-level custom properties, work item templates, wiki plus wiki versions (20 versions / 30 days), basic exports, time tracking with historical worklogs, initiatives, basic teamspaces, basic dashboards, milestones, published views, public/private/secret projects, active cycles, integrations (GitHub, GitLab, Slack, Sentry, Draw.io), RBAC roles and 5 guests per paid member. — [Plane pricing](https://plane.so/pricing)
- **Business** adds project templates, recurring work items, releases, a single workflow, auto-transfer and auto-schedule for cycles, intake by email and forms, "Customers", nested/shared pages, page comments, wiki versions (60 / 90 days), queued exports, advanced dashboards and widgets, advanced teamspaces, bulk transfers/conversions, SAML/OIDC on cloud, and Confluence and Notion importers. — [Plane pricing](https://plane.so/pricing)
- **Enterprise Grid** adds granular access control, group-based access, work-item-level security, multiple workflows with approvals, custom SLAs, LDAP plus group sync, API-enabled audit logs, "Databases", unlimited page versions, and migration services. — [Plane pricing](https://plane.so/pricing)
- A May 2026 third-party teardown lists epics and initiatives, teamspaces, wiki, dashboards, time tracking and custom fields as Pro-gated. It lists workflows/approvals, RBAC, templates and recurring items as Business-gated, and integrations/marketplace as Pro-gated, which it calls "a deliberate growth lever". — [dev.to pricing teardown, 2026-05-27](https://dev.to/beton/plane-pricing-teardown-2026-7ca)
- Architecture services include **Silo** (GitHub/GitLab/Slack integrations: OAuth, webhooks) and **Intake** (email to work items, needs SMTP/DNS). — [Plane architecture docs](https://developers.plane.so/self-hosting/plane-architecture)
- **Mobile:** native iOS and Android apps ("Plane: Projects, Wiki, AI"). They are available **only on commercial editions**, so CE users must upgrade. The v2.0.0 redesign (May 2026) added Plane AI on mobile. v2.7.0 (Oct 2026) added work item types. v2.9.0 (31 Oct 2026) added member management. iOS has home-screen widgets and Android does not yet. — [Plane mobile docs](https://docs.plane.so/devices/mobile), [Plane download](https://plane.so/download), [Mobile changelog](https://plane.so/changelog/mobile), [App Store](https://apps.apple.com/app/id6657986465), [Google Play](https://play.google.com/store/apps/details?id=com.plane.so)
- A Google Play reviewer complained that the listing doesn't say the app supports only commercial self-hosted (a single user opinion). — via search summary of [Google Play](https://play.google.com/store/apps/details?id=com.plane.so)
- **MCP:** there is an official open-source Plane MCP server (MIT). The hosted server only reaches Plane Cloud. Self-hosted users run it locally with `PLANE_BASE_URL`. It calls the Plane REST API directly and doesn't consume Plane AI credits. — [Plane MCP server docs](https://developers.plane.so/dev-tools/mcp-server), [self-host MCP](https://developers.plane.so/dev-tools/mcp-server-self-host), [MCP connectors](https://docs.plane.so/ai/mcp-connectors)
- The REST API is the core for all frontends ("All frontend services use it for CRUD"). — [Plane architecture docs](https://developers.plane.so/self-hosting/plane-architecture)

### Inferences

- Plane competes on breadth, aiming to be Jira + Confluence + Linear in one. Wiki, "Databases", Customers and Releases are Notion/Jira-like scope rather than Linear's focused issue tracker.
- Gating is aggressive. Integrations (GitHub/Slack), custom properties, work item types, time tracking, initiatives, dashboards and **mobile** are all paid. For a self-hoster on CE, the free product is a fairly bare issue tracker. Clyra has room to offer a generous free self-hosted core (for example, GitHub integration and mobile/PWA in the free tier).

### Gaps

- I didn't verify the webhook feature details or the exact tier for API/webhooks.
- I didn't verify whether "epics" is a distinct object or a work item type in late 2026. The teardown lists epics as Pro, but the official pricing page I fetched doesn't mention epics.

## 2. Editions and pricing

### Takeaway

Cloud: Free ($0, up to 12 users), Pro ($6/user/month annual, $8 monthly), Business ($13 annual, $15 monthly), Enterprise Grid (custom). Self-hosted comes in three variants: Community Edition (AGPL, free, unlimited users, Free-tier features only), Commercial Edition (closed-source, installed via Prime CLI, 12 free seats, then a license key unlocks Pro/Business), and Air-gapped (license file, offline bundles). Since April 2026, new self-hosted purchases have a 10-seat minimum (Commercial) or a 100-seat minimum (Air-gapped).

### Cited Findings

- Cloud prices: Pro $8/user monthly or $6 annual; Business $15 monthly or $13 annual; Free capped at 12 users; Enterprise Grid custom. Two-week trial on Pro and Business. — [Plane pricing](https://plane.so/pricing)
- AI credits **conflict**: the official pricing page says Free has no AI credits, Pro has 500 credits/seat/month and Business has 1,000. A May 2026 third-party teardown says Free 500, Pro 1,000, Business 2,000. — [Plane pricing](https://plane.so/pricing); contradicted by [dev.to teardown](https://dev.to/beton/plane-pricing-teardown-2026-7ca). Treat the official page (fetched Dec 2026) as current.
- SAML/OIDC is available in Pro only for self-hosted. On cloud it needs Business. — [Plane pricing](https://plane.so/pricing)
- Editions: **Community** is AGPL v3 open source and "same as Cloud Free tier". **Commercial** is closed source, has "full parity with Cloud" and "12 free seats per workspace". **Airgapped** is commercial, closed source, fully isolated and pulls updates from your own registry. CE users "must switch to Commercial before buying paid plans". Each edition has its own codebase and release cycle, and Cloud is the testbed. — [Editions and versions](https://developers.plane.so/self-hosting/editions-and-versions)
- Commercial Edition is installed with the Prime CLI and runs on a free tier until a license key is applied. It needs outbound internet for license activation, plan sync and updates. Air-gapped uses license-file activation and signed offline bundles under 2 GB, with "no external calls, no telemetry". Licenses are bought through the Prime portal, and AWS Marketplace billing is also offered. — [Plane self-hosted](https://plane.so/self-hosted)
- On the Prime portal you choose the seat count yourself, and mid-cycle changes are prorated. — via [Plane billing docs](https://docs.plane.so/core-concepts/workspaces/billing), [manage licenses](https://docs.plane.so/workspaces-and-users/manage-licenses)
- Seat minimums (announced 16 Apr 2026, effective 24 Apr 2026, new purchases only): Commercial Pro/Business 10 seats, Air-gapped 100 seats (exceptions handled by sales), CE unchanged with no minimum, Cloud unchanged. — [Plane forum announcement](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)
- Self-hosted per-seat price: one aggregator lists Commercial "from $7 per seat/month". I couldn't confirm it on official pages. — [apis.io listing](https://apis.io/plans/plane-so/plane-so-plans-pricing/) (unverified)
- Legacy **Plane One** was a one-time perpetual self-hosted license (time tracking, OIDC, SAML, bulk ops) that was announced with the seed round (2023/24). It was sunset with one year of support (the "March 14th" sunset was mentioned in a March 2025 post). — [Plane blog, Mar 2025](https://plane.so/blog/winning-self-hosted-project-management-category), [CXOToday](https://cxotoday.com/media-coverage/tech-startup-plane-raises-4-million-in-seed-round-unveils-groundbreaking-plane-one-self-managed-instance-plan/)
- Licensing mechanics: a separate commercial repo (`plane-ee`) is built on the community code. Feature flags come from an in-house OpenFeature-based service. The "Disco" licensing system integrates with Stripe and generates keys. The Prime CLI prompts for the key. Instances **phone home at least every 3 days** to validate the license. — [Plane blog, Mar 2025](https://plane.so/blog/winning-self-hosted-project-management-category)
- Comparison claim: for 10 people, Plane Pro costs $720/year against Linear at about $1,200/year (Linear at $10/seat). — [dev.to teardown](https://dev.to/beton/plane-pricing-teardown-2026-7ca)

### Inferences

- The model is open core with **two different codebases** (AGPL CE vs closed Commercial). Switching from CE to paid is a migration, not a key toggle, which is friction for the user. The 3-day phone-home is a pain point for privacy-sensitive buyers short of air-gapped, and Air-gapped needs at least 100 seats.
- Plane is undercutting Linear on price ($6 vs about $10). Clyra's subscription plus bundled Claude AI usage needs to justify its price on AI value.
- Clyra can differentiate with a single codebase, a license key that unlocks features in place, no forced migration and no mandatory phone-home (an offline key is fine for small teams too).

### Gaps

- I found no official per-seat price for self-hosted Commercial Pro/Business (the pricing page's self-hosted toggle didn't render in the fetch).
- I didn't find exact Enterprise Grid price points.

## 3. Architecture and stack

### Takeaway

Plane is a pnpm + Turborepo monorepo. The backend is Django 5.2 + DRF (Python 3.12) with Celery workers/beat over RabbitMQ. The frontends are React Router v7 (Vite) SPAs (they **migrated off Next.js**) using MobX + SWR. A Node "live" server runs Hocuspocus/Yjs/Tiptap for collaborative pages. Data stores are Postgres 15.7+/16, Valkey (Redis) and S3-compatible storage. Work item sync is REST-based, not local-first.

### Cited Findings

- Repo layout: `apps/` = admin, api, live, proxy, space, web. `packages/` = blocks, codemods, constants, decorators, editor, hooks, i18n, logger, services, shared-state, tailwind-config, types, typescript-config, utils. `deployments/` = aio, cli, kubernetes, swarm, tests. Root has `turbo.json`, `pnpm-workspace.yaml`, `setup.sh`, `AGENTS.md` and `.claude/skills/`. — [GitHub repo](https://github.com/makeplane/plane), GitHub API (2026-12-23)
- `apps/web`: `react-router dev/build`, served as a static SPA via `serve -s build/client`. Deps include mobx/mobx-react, swr, axios, @atlaskit/pragmatic-drag-and-drop, @base-ui/react, @makeplane/propel (design system), cmdk, recharts, @tanstack/react-table, comlink (web workers), Tailwind v4 (@tailwindcss/postcss). Lint/format with oxlint/oxfmt. Version 1.5.2. — [apps/web/package.json](https://github.com/makeplane/plane/blob/preview/apps/web/package.json)
- The web app's lint budget is `oxlint --max-warnings=11957`, which suggests a large accumulated lint debt. — [apps/web/package.json](https://github.com/makeplane/plane/blob/preview/apps/web/package.json)
- `apps/live` is described as "A realtime collaborative server powers Plane's rich text editor". Deps: @hocuspocus/server with database and redis extensions, yjs, y-protocols, @tiptap/y-tiptap, express + express-ws, ioredis, redlock, effect, @react-pdf/renderer (PDF export). — [apps/live/package.json](https://github.com/makeplane/plane/blob/preview/apps/live/package.json)
- API deps (pyproject): Django 5.2.20, djangorestframework 3.18.3, psycopg 3.3, celery 5.5.3 + django_celery_beat + django-celery-results, channels 4.3.2, uvicorn/gunicorn, django-redis, django-storages + boto3, openai 1.63.2, uv lockfile. Python 3.12. — [apps/api/pyproject.toml](https://github.com/makeplane/plane/blob/preview/apps/api/pyproject.toml)
- Services: Web, Space (public publishing of projects/views/pages without login), Admin (instance admin, "God mode"), API (REST), Worker (pulls jobs from RabbitMQ), Beat worker (cron), Migrator (runs and exits), Proxy (Caddy with auto SSL in Docker), Live (WebSockets: cursors, presence, live updates), Monitor (license validation), Silo (integrations), Intake (email). Infra: PostgreSQL 15.7+ or 16.x, Redis/Valkey (cache, sessions, collab state), RabbitMQ, MinIO/S3, optional OpenSearch. — [Plane architecture docs](https://developers.plane.so/self-hosting/plane-architecture)
- CE compose images: plane-frontend, plane-space, plane-admin, plane-live, plane-backend (×4: api, worker, beat-worker, migrator), postgres:15.7-alpine, valkey/valkey:7.2.11-alpine, rabbitmq:3.13.6-management-alpine, **pgsty/silo** (a MinIO-compatible image replacing MinIO) and plane-proxy. That makes **13 containers** for CE. — [deployments/cli/community/docker-compose.yml](https://github.com/makeplane/plane/blob/preview/deployments/cli/community/docker-compose.yml)
- The README's "Built with" section lists React Router, Django and Node.js. Repo topics include Vite. — [GitHub README](https://github.com/makeplane/plane)

### Inferences

- Real-time for work items appears to be REST + MobX stores (with SWR revalidation), possibly with some WebSocket push. Only pages get true CRDT collaboration (Yjs/Hocuspocus). No local-first sync engine (Replicache/Zero/Linear-style) shows up in the web deps. This likely explains why reviewers see Plane as slower than Linear (see section 7), and it's a clear technical differentiation opportunity for Clyra: a local-first sync engine for issues.
- The polyglot stack (Python + Node + RabbitMQ + Valkey + S3) is why there are so many containers. A single-language backend could make Clyra's self-hosting much lighter.

### Gaps

- I didn't confirm whether Django Channels is used for live issue updates or how issue-list real-time propagation works (no doc found).

## 4. Deployment and self-hosting ops

### Takeaway

Plane offers many install paths: the `setup.sh` menu (CE), the Prime CLI (Commercial), Helm, Docker Swarm, an all-in-one container (evaluation only), Coolify/Portainer/DigitalOcean/AWS one-click, and air-gapped bundles. The vendor states a minimum of 4 vCPU / 8 GB / 50 GB. Upgrades on CE are manual, and memory-constrained migrations are a known failure mode.

### Cited Findings

- Methods: Docker Compose via Prime CLI (Express mode uses defaults, Advanced mode brings your own Postgres/Redis/S3), Kubernetes Helm (HA/autoscaling), Docker Swarm, Docker AIO ("evaluation only, not production"), one-click on AWS, DigitalOcean, Coolify and Portainer, and AWS Marketplace. Minimum 4 CPU, 8 GB RAM, 50 GB storage. Plane AI adds OpenSearch plus a dedicated DB. — [Plane self-hosted](https://plane.so/self-hosted)
- Requirements **conflict**: the Docker Compose docs list 2 CPU / 4 GB RAM (8 GB recommended) for Commercial, and t3.medium on AWS for CE. — [Docker Compose docs](https://developers.plane.so/self-hosting/methods/docker-compose); the [self-hosted page](https://plane.so/self-hosted) says 4 CPU / 8 GB.
- CE install: download `setup.sh` from the latest release, run it and choose 1 (Install), which generates `plane-app/docker-compose.yaml` + `plane.env`. Edit `WEB_URL`, `CORS_ALLOWED_ORIGINS` and the ports, then choose 2 (Start). The menu also offers Stop, Restart, Upgrade (5) and Backup Data (7). — [Docker Compose docs](https://developers.plane.so/self-hosting/methods/docker-compose)
- Instance admin is called "God mode" (the admin app). — [GitHub README](https://github.com/makeplane/plane), [architecture](https://developers.plane.so/self-hosting/plane-architecture)
- "Auto-updates are not yet available on the Community Edition; manual upgrades take two extra steps compared to the Commercial CLI." "Plane Doctor" diagnostics exist only for Commercial. — via search summary of [Plane blog: Jira Server alternative](https://plane.so/blog/self-hosted-project-management-jira-server-alternative), [Self-hosting 101](https://developers.plane.so/self-hosting/self-hosting-101)
- Plane claims "100,000+ Docker + 44,000 Kubernetes deploys". — [Plane blog](https://plane.so/blog/streamlining-self-hosting-managing-100k-docker-44000-kubernetes-deploys-ease) (vendor claim)
- Release cadence is fast: v1.5.2 shipped 2026-12-15 and v1.5.3 on 2026-12-21, with RC tags before each. The default branch is `preview`. — GitHub API releases (2026-12-23), [Releases](https://github.com/makeplane/plane/releases)
- A March 2025 post says self-hosted builds ship about **15 days after Cloud**. — [Plane blog, Mar 2025](https://plane.so/blog/winning-self-hosted-project-management-category)

### Inferences

- The install experience is now fairly polished on Commercial (Prime CLI, Doctor, auto-updates). CE gets a second-class ops experience, which is another lever pushing users toward Commercial.

### Gaps

- I didn't fetch the detailed backup/restore procedure docs.

## 5. Licensing

### Takeaway

The core is AGPL-3.0 (LICENSE.txt). Commercial features live in a separate closed-source codebase (`plane-ee`) with license-key/feature-flag gating and periodic phone-home. I found no evidence of a license change (such as a move to BSL).

### Cited Findings

- License AGPL-3.0 (LICENSE.txt). The package.json files declare `"license": "AGPL-3.0"` and `"author": "Plane Software Inc."`. — [GitHub repo](https://github.com/makeplane/plane), [apps/live/package.json](https://github.com/makeplane/plane/blob/preview/apps/live/package.json)
- Commercial and Airgapped editions are "closed source". — [Editions and versions](https://developers.plane.so/self-hosting/editions-and-versions)
- Open core: `plane-ee` is a separate repo, with OpenFeature-based flags, the Disco licensing service + Stripe, and a phone-home every 3 days or less. — [Plane blog, Mar 2025](https://plane.so/blog/winning-self-hosted-project-management-category)
- The MCP server is MIT-licensed. — [Plane MCP docs](https://developers.plane.so/dev-tools/mcp-server)

### Inferences

- Because CE is AGPL with features held back in a separate private repo, community forks can't easily get paid features, and Plane can't take community code into the closed edition unless it holds rights (see the CLA gap below).

### Gaps

- **CLA:** a grep of CONTRIBUTING.md for "CLA" or "license" returned nothing. I couldn't confirm whether a CLA bot is used on PRs.
- I found no reliable source about licensing controversies.

## 6. Company and traction

### Takeaway

Plane Software Inc. was founded in Nov 2022 by Vamsi and Vihar Kurama, with HQ in Delaware and India. Its only verified funding is a $4M seed from OSS Capital (announced Nov 2023 on its blog, with press in Apr 2024). The repo has about 64.6k GitHub stars. Vendor claims include "50,000+ teams in production" and "1M+ users".

### Cited Findings

- $4M seed led by OSS Capital. Plane's blog post is dated 19 Nov 2023 and press/CB Insights date it 24 Apr 2024. It was announced alongside Plane One. — [Plane blog](https://plane.so/blog/plane-raises-4m-seed), [Entrackr](https://entrackr.com/2024/04/tech-startup-plane-raises-4-mn-in-seed-round/), [TechCrunch Nov 2023](https://techcrunch.com/2023/11/28/plane-takes-on-jira-with-open-source-project-management-tools-for-software-teams/)
- CB Insights says founders Vamsi and Vihar Kurama, founded Nov 2022, $4M across 1 round, acquired a company called "Sort" in May 2025. Startup Intros claims an $11M total, which is unverified. — via search summary of [CB Insights](https://www.cbinsights.com/company/plane/financials), [Startup Intros](https://startupintros.com/news/2023-11-28-plane-seed)
- GitHub as of 2026-12-23: 64,577 stars, 6,797 forks, 1,391 open issues. Repo created 2022-11-19. — GitHub API
- "50,000+ teams run Plane in production", with logos of Sony, Accenture and Aramco, plus GDPR, HIPAA, ISO 27001 and SOC 2 badges. — [Plane self-hosted](https://plane.so/self-hosted) (vendor claim)
- "Over 1 million users". — via [Plane testimonials](https://plane.so/testimonials) (vendor claim)
- "500K+ Docker pulls in less than a year", and Plane One revenue reached "six figures" (as of Mar 2025). — [Plane blog](https://plane.so/blog/winning-self-hosted-project-management-category)

### Inferences

- Plane is still lightly funded relative to its scope (one verified $4M seed). That may partly explain the paywall tightening (seat minimums in Apr 2026) and the breadth-over-polish trade-off.

### Gaps

- I found no verified Series A or later funding (searches turned up none). Headcount and ARR weren't found.

## 7. AI features

### Takeaway

Plane AI has "Ask" and "Build" modes and agents. On Cloud it's credit-metered by tier. On self-hosted Commercial it arrived around 3 March 2026 as BYOK (OpenAI, Anthropic, or a custom endpoint such as Ollama/LiteLLM), and it's not available on CE. An official MIT MCP server exists.

### Cited Findings

- Plane AI **Ask** answers questions about workspace data. **Build** creates and updates work items, bulk-edits, moves unfinished work between cycles, links dependencies and restructures modules. It also summarizes pages and structures notes. Self-hosted launch was set for 3 Mar 2026 on commercial instances via BYOK with OpenAI or Anthropic keys (GPT-5.2, GPT-5, GPT-4.1, Claude Sonnet 4.5, Claude 4). Plane says it doesn't retain keys or prompts, and LLM calls go directly from the customer's infra. — [Plane blog, 2026-01-30](https://plane.so/blog/plane-ai-is-coming-to-self-hosted-deployments)
- Requirements **conflict**: the blog says "no new services to deploy". The self-hosting guide requires an LLM key (OpenAI, Anthropic or Baseten) plus a dedicated database and supports one custom LLM (Ollama/LiteLLM examples). The self-hosted page says Plane AI adds OpenSearch plus a dedicated DB. — [Plane AI self-host guide](https://developers.plane.so/self-hosting/govern/plane-ai), [Plane self-hosted](https://plane.so/self-hosted)
- Cloud AI: Pro gets 500 credits/seat/month, AI agents and a usage dashboard. Business gets 1,000 credits, per-agent limits and usage reports. Enterprise gets flexible allocation. Free gets none. — [Plane pricing](https://plane.so/pricing)
- Mobile v2.4.0 changelog mentions "AI autopilot skills". — [Plane changelog](https://plane.so/changelog/release-v2-4-0-ai-autopilot-skills-catch-up-widget)
- Plane markets "sovereignty across the entire stack" (self-hosted AI). — [Plane blog](https://plane.so/blog/sovereignty-across-the-entire-stack)

### Inferences

- Plane already does BYOK AI on self-hosted, so "self-hosted plus AI" alone won't differentiate Clyra. Two things could: **bundled managed AI usage inside the subscription** (no keys to manage) for self-hosted instances, and agentic coding integration (for example, Claude Code / MCP-driven issue-to-PR flows). Plane's MCP server is a thin REST wrapper.

### Gaps

- I didn't verify the names "Pi" or "Plane Intelligence" in late 2026. I found no details on agent pricing beyond credits.

## 8. Weaknesses and complaints

### Takeaway

The recurring themes: slower and less polished than Linear on large projects, heavy feature gating (integrations, mobile, custom fields all paid), self-hosting ops pain (13 containers, manual CE upgrades, OOM-killed migrations, OAuth regressions), bugs and regressions from a fast release cadence, and a large open-issue backlog.

### Cited Findings

- Listicler says "UI polish and performance don't match Linear's buttery-smooth experience — noticeable during heavy use". Another comparison says UI performance lags Linear on large projects, and that self-hosting requires DevOps expertise. — [Listicler](https://listicler.com/comparisons/linear-vs-plane-open-source-dev-teams), [zerointel comparison, Mar 2026](https://zerointel.pages.dev/comparisons/plane-vs-linear.html) (affiliate-style sources, so use with caution)
- I found no benchmarked speed comparison. Plane's own page claims it is fast "at enterprise scale". — [Plane vs Linear](https://plane.so/plane-vs-linear)
- Early reviews: one reviewer called Plane "promising but unstable", with "serious bugs — lost the issue draft I created". An HN commenter said it "feels like an open source toolkit that needs a dedicated direction". — [The New Stack test flight](https://thenewstack.io/taking-plane-for-a-test-flight-can-it-fly-higher-than-jira/) (2023, dated)
- Self-hosting issues: on a 4 GB VPS the migrator gets OOM-killed mid-upgrade, which leaves a half-migrated schema and a broken instance. — [RamNode guide](https://ramnode.com/guides/plane)
- Forum threads: GitHub/GitLab/Google OAuth can't be enabled in CE v1.3.0, OAuth toggles turn themselves off, and Docker image pull rate limits. — [Plane forum self-hosted category](https://forum.plane.so/c/support/self-hosted/7)
- A GitHub issue reports that a minor upgrade broke file permissions (2.3.3 worked, 2.3.7 broken) and that the AIO image is buggy with single-quoted volume mounts. — [GitHub issue #8708](https://github.com/makeplane/plane/issues/8708) (single report)
- 1,391 open issues as of 2026-12-23. — GitHub API
- The mobile app is commercial-only, and a Play Store reviewer complained the listing didn't make this clear. — [Plane download](https://plane.so/download), [Google Play](https://play.google.com/store/apps/details?id=com.plane.so)
- Seat minimums (10 / 100) introduced Apr 2026 for new self-hosted purchases. — [Plane forum](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)

### Inferences

- Clyra's opportunities map directly onto these weaknesses:
  1. Linear-grade speed via a local-first sync architecture.
  2. A lean self-host footprint (fewer containers, single binary or a small compose file, safe migrations, built-in backup and auto-update in the free edition).
  3. A more generous self-hosted free core (integrations and mobile/PWA included).
  4. One codebase with in-place license unlock.
  5. Bundled AI usage.

### Gaps

- Reddit (r/selfhosted) couldn't be fetched (blocked), and the search didn't surface specific threads. I didn't collect G2 review data for Plane. The HN 2023 launch thread itself wasn't retrieved (saashub referenced "news.ycombinator 2023-05-30 Plane open source alternative to Jira").
