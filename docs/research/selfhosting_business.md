# Self-hosting expectations & open-core business model for Clyra (research as of 2026-12-23)

Scope: (A) what buyers expect from self-hosted B2B dev/productivity software; (B) licensing, pricing benchmarks, AI monetization and open-core revenue examples. Research budget was limited (~19 tool calls), so some sub-questions are recorded as Gaps rather than answered. Many pricing figures come from third-party trackers, and this is flagged where it applies. Where vendor pages were fetched directly, they are named.

---

## A1. Deployment packaging: what is the expected standard?

### Takeaway

Ship **Docker Compose first**, keep the container count small, and make every stateful dependency swappable for an external managed service. Add Helm/Kubernetes only for paying enterprise and air-gapped buyers, and keep it narrow. PostHog dropped Kubernetes because few users ran it and it cost a lot to maintain. Plane sells a separate "Air-gapped" SKU with offline bundles.

### Cited Findings

- Self-hosters repeatedly call Docker Compose "the easiest way to self-host": copy the vendor's compose file, edit the commented values, run `docker compose up`. A recurring complaint is vendors that document only long `docker run` one-liners instead of an example `docker-compose.yml`. — [lemmy selfhosted thread](https://communities.stormux.org/post/23374/98527); [lemmy thread](https://lemmy.klein.ruhr/post/195291/818154)
- Users accept multi-container apps (Immich and Paperless run about 4 containers, Nextcloud AIO 5–6) and don't treat container count itself as a problem ("a container is just a process"). — [How many containers… (lemmy.world)](https://deddit.petersanchez.com/g/selfhosted@lemmy.world/p/BMd137SPl16CTdbM21-How-many-containers-are-you-all-running)
- PostHog sunset its Kubernetes/Helm deployment (security updates ran until at least May 31, 2024). Only about 3.5% of users ran it, and PostHog said it "does not serve either free users or our paid customers". The Docker Compose "hobby" deploy remains, MIT-licensed, with no guarantees, and PostHog stopped selling self-hosted licenses altogether in favour of Cloud. — [PostHog blog: Sunsetting Kubernetes support](https://posthog.com/blog/sunsetting-helm-support-posthog); [PostHog self-host disclaimer](https://posthog.com/docs/self-host/open-source/disclaimer)
- GitLab supports license injection through env var, config file path, Omnibus `initial_license_file`, **or Helm `global.gitlab.license`**, so every packaging path supports licensing as code. — [GitLab docs: license file](https://docs.gitlab.com/administration/license_file)
- Plane splits self-hosting into Community (AGPL-3.0, free, no seat limits), Commercial (Pro/Business, self-hosted) and **Air-gapped**, aimed at "regulated and offline deployments, including offline install bundles, Prime licensing, and disconnected environments". — [Plane forum announcement](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)
- Twenty is listed on AWS Marketplace, so marketplace listings are a distribution channel for self-hosted open-core products. — [AWS Marketplace listing](https://aws.amazon.com/marketplace/pp/prodview-o42iue3wpokve)

### Inferences

- Recommended Clyra packaging ladder:
  1. `docker compose up` with about 3–4 containers: app (API and web in one image, or two), worker, Postgres, plus Redis or a Postgres-based queue. Default to bundled MinIO or local-disk storage, with a switch to S3.
  2. Env flags for external Postgres, Redis and S3 so teams can use RDS, ElastiCache and S3.
  3. Multi-arch images (amd64 and arm64).
  4. A Helm chart for enterprise.
  5. An air-gapped bundle (image tarballs plus checksums, documented for a private registry) as a paid SKU.
  6. One-click templates (Coolify, Railway, Render, DO Marketplace) as cheap top-of-funnel.
- A TypeScript/Postgres stack that avoids ClickHouse, Kafka and Elasticsearch can be much smaller than PostHog or Sentry, and a small footprint is a selling point in its own right. Use Postgres FTS before adding a search engine.

### Gaps

- I didn't fetch Sentry self-hosted's container count or minimum requirements, or the Coolify/Railway template ecosystem, and I found no survey data on ARM demand.

---

## A2. Operations: upgrades, backups, observability, telemetry, offline

### Takeaway

I couldn't verify most operational best practices from primary sources in the time available. The one well-documented pattern is how licensing behaves in offline and air-gapped setups: GitLab and Plane both treat air-gapped as a distinct, approval-based or minimum-seat product.

### Cited Findings

- GitLab offline instances activated with a license file are asked to export a usage file and email it monthly. Missing it triggers reminder banners and emails, not a lockout. — [GitLab docs: license file](https://docs.gitlab.com/administration/license_file)
- GitLab's "Offline Cloud License" for air-gapped 15.0+ instances is approval-only, and customers provide usage data manually each month. — [GitLab Cloud Licensing overview](https://about.gitlab.com/pricing/licensing-faq/cloud-licensing/)
- Infisical online license keys validate against a license server, and customers on restricted networks must allowlist two IPs. Offline keys need no server access and are auto-detected from the key format. — [Infisical docs: EE](https://infisical.com/docs/self-hosting/ee.md)

### Inferences

- Treat these as baseline expectations (from industry norms, not verified here):
  - Forward-only, backward-compatible migrations (expand/contract) that run automatically on boot with an advisory lock.
  - `/healthz` and `/readyz` endpoints.
  - A Prometheus `/metrics` endpoint and OTLP traces.
  - `pg_dump`-based backup and restore docs, plus S3 object backup.
  - Anonymous usage telemetry that is opt-out, documented, and disabled when air-gapped.
  - A documented upgrade path that never requires skipping versions, or that lists the required stop versions.

### Gaps

- No primary sources gathered on zero-downtime migration practices, OpenTelemetry adoption in comparable products, or r/selfhosted views on telemetry opt-out. A follow-up research pass is needed.

---

## A3. Enterprise requirements: which features get gated, and where

### Takeaway

SSO/SAML, SCIM, audit logs, granular RBAC and SLAs are the common enterprise-tier gates. Linear gates SAML, SCIM and audit logs behind Enterprise only. Plane uses a tactical difference: **SAML/OIDC is included in self-hosted Pro ($6) but not cloud Pro**, while LDAP, group sync and audit logs are reserved for Enterprise Grid.

### Cited Findings

- **Linear**: Free, Basic and Business offer only Google SSO. SAML, **SCIM** and the **audit log** are Enterprise-only, as is the uptime SLA. Guest accounts start at Business. API rate limits are 2× standard on Business and 5× on Enterprise. — [linear.app/pricing](https://linear.app/pricing.md)
- **Plane**: SAML/OIDC is on self-hosted Pro but not cloud Pro. Business has SSO on both. LDAP/group sync, API-enabled audit logs and "Granular Access Control" are Enterprise Grid only. SCIM isn't listed. — [plane.so/pricing](https://plane.so/pricing.md)
- **Documenso Enterprise** unlocks SSO, embed white-labelling, CSC signing and 21 CFR Part 11 compliance. The commercial license also **removes AGPL source-disclosure obligations**. — [Documenso docs: Enterprise Edition](https://docs.documenso.com/users/licenses/enterprise-edition); [license config](https://docs.documenso.com/docs/self-hosting/configuration/license)
- **Twenty** Organization (self-hosted) key unlocks SSO, row-level permissions, AI usage tracking, a "commercial license exception" and support. — [Twenty docs: pricing plans](https://docs.twenty.com/user-guide/billing/capabilities/pricing-plans); [AWS listing](https://aws.amazon.com/marketplace/pp/prodview-o42iue3wpokve)

### Inferences

- Proposed gating for Clyra:
  - **Community** (AGPL): unlimited users, core issue tracking, OIDC login through a generic provider (cheap goodwill).
  - **Business**: SAML, granular roles, guests, advanced automations.
  - **Enterprise**: SCIM, LDAP, audit log export/streaming, data-retention policies, an SLA and the air-gapped bundle.
- Like Documenso, sell the commercial license as an "AGPL exception" for companies whose legal teams ban AGPL. This is a real purchase driver.

### Gaps

- I gathered no sources on SOC 2/ISO 27001 timing for early-stage open-core startups, on GDPR/data residency requirements for self-hosted vs cloud, or on how often RFPs require encryption at rest.

---

## A4. License-key enforcement for paid self-hosted tiers

### Takeaway

The dominant pattern is a **license key in an env var or uploaded file, validated at startup**, with an online mode and an **offline/signed mode for air-gapped customers**. Enforcement is soft: banners, a small overage allowance, paying for overage at renewal. On expiry, paid features are disabled or the instance goes read-only; data is never deleted.

### Cited Findings

- **GitLab**: base64 `.gitlab-license` file, or a 24-character cloud activation code (the default, which syncs automatically and doesn't need re-applying on renewal). Overage of 10% or less is allowed and paid at renewal. Above 10%, more seats must be bought before the license applies. On expiry, the instance becomes read-only (pushes and issue creation locked). After more than 30 days expired, a new subscription is required. Seats are counted as maximum concurrent users ("concurrent software license"). — [GitLab docs](https://docs.gitlab.com/administration/license_file); [Cloud licensing](https://about.gitlab.com/pricing/licensing-faq/cloud-licensing/); [GitLab handbook glossary](https://handbook.gitlab.com/handbook/support/license-and-renewals/license-and-renewals-glossary)
- GitLab offers **quarterly reconciliation** as an alternative to annual true-ups in arrears. — [GitLab handbook: true-ups](https://handbook.gitlab.com/handbook/business-technology/enterprise-applications/quote-to-cash/troubleshooting)
- **Cal.com**: `CALCOM_LICENSE_KEY` env var, needed for self-hosting the Ultimate/Platform plan. Separate dev and production keys exist, and the production key works only in production. — [Cal.com docs: license key](https://cal.com/docs/how-to-guides/acquire-and-manage-a-license-key)
- **Documenso**: `NEXT_PRIVATE_DOCUMENSO_LICENSE_KEY` env var, obtained from license.documenso.com after a sales-led purchase, then the instance is restarted. — [Documenso docs](https://docs.documenso.com/docs/self-hosting/configuration/license)
- **Infisical**: `LICENSE_KEY` env var covers online and offline keys. On expiry the instance keeps running and licensed features are disabled. A free "Homelab" license covers up to 10 identities for 1 year for non-commercial use. — [Infisical docs](https://infisical.com/docs/self-hosting/ee.md)
- **Docmost**: license keys are validated offline with no internet needed, and an uploaded license file is supported. — [Docmost editions](https://docmost.com/docs/editions)
- **Twenty**: an in-app flow (Settings → Admin Panel → Enterprise → Get Enterprise Key) with Stripe checkout; the key is pasted back in. — [Twenty docs](https://docs.twenty.com/user-guide/billing/capabilities/pricing-plans)
- **Plane**: self-hosted buyers enter their seat count manually through the "Prime" portal. — [Plane docs: billing](https://docs.plane.so/workspaces-and-users/billing-and-plans); [DEV teardown](https://dev.to/beton/plane-pricing-teardown-2026-7ca)

### Inferences

- Recommended Clyra design:
  - **Key format**: an Ed25519-signed JWT-like license (claims: org, tier, seats, features[], expiry, instance_id optional), verified offline with a public key embedded in the binary.
  - **Online mode**: a periodic optional heartbeat for seat sync and auto-renewal.
  - **Air-gapped mode**: a usage-report export, following GitLab.
  - **Enforcement**: soft. A 10% overage grace (GitLab), banners at 30 days before expiry, and paid features turning off on expiry while core stays usable (Infisical). Avoid going fully read-only for Community features.
  - **Purchase flow**: self-serve in-app (Twenty's Stripe flow) for Business; sales-led for Enterprise.
- Gating code: keep EE code in an `ee/` directory, or mark files with `@license Enterprise` (Twenty: about 240 server files marked so, per [ibl.ai](https://ibl.ai/blog/mit-licensed-crm-you-can-run-yourself.md) and [isitreallyfoss](https://isitreallyfoss.com/projects/twenty)), under a separate commercial license.

### Gaps

- I couldn't confirm from fetched docs whether GitLab's or Infisical's offline keys are cryptographically signed. I believe GitLab uses an RSA-signed license through its `gitlab-license` gem, but that comes from memory and wasn't verified here. Mattermost's, Sentry's and n8n's license mechanisms weren't fetched.

---

## B1. License options and tradeoffs

### Takeaway

For a product whose main threat is a cloud provider reselling it, the realistic choices are **AGPL-3.0 core plus a commercial `ee/` license** (Plane, Documenso, Twenty, Cal.com historically) or **FSL**: source-available, no competing use, converts to Apache-2.0/MIT after 2 years (Sentry, Codecov, GitButler, Keygen). AGPL keeps the OSI "open source" label and goodwill with r/selfhosted. FSL gives stronger anti-competitor protection but gets criticized as "not open source". Your plan (AGPL core plus EE) matches the closest competitor, Plane.

### Cited Findings

- **Plane Community Edition is AGPL-3.0**, free, with no seat limits. — [Plane forum](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)
- **Documenso**: AGPL-3.0 Community Edition. The Enterprise commercial license removes AGPL disclosure requirements. — [Documenso Community Edition policy](https://docs.documenso.com/docs/policies/community-edition); [Enterprise Edition](https://docs.documenso.com/users/licenses/enterprise-edition)
- **Twenty**: AGPLv3 core plus commercially licensed files in the same repo. Using them outside the LICENSE terms requires a commercial agreement. — [isitreallyfoss: Twenty](https://isitreallyfoss.com/projects/twenty); [hackceleration open-source CRM licenses](https://hackceleration.com/labs/free/open-source-crm)
- **FSL**: a "Fair Source" license that permits any purpose except a Competing Use and converts to Apache 2.0 or MIT after two years. Sentry relicensed Sentry and Codecov to FSL in 2023, as a simpler successor to BSL. Sentry called BSL's variable "Additional Use Grant" a serious flaw. — [fsl.software](https://fsl.software/); [Sentry blog](https://blog.sentry.io/introducing-the-functional-source-license-freedom-without-free-riding.md)
- Fair Source adopters include GitButler, Keygen, CodeCrafters, PowerSync and Ptah.sh. Alternative fair-source licenses are the Fair Core License (FCL) and BSL. — [TechCrunch, Sept 2024](https://techcrunch.com/2024/09/22/some-startups-are-going-fair-source-to-avoid-the-pitfalls-of-open-source-licensing/)
- Criticism: "Fair source licenses are not open source licenses because the freedoms they grant do not apply to everyone." The Register said it would "further muddy the open-source licensing waters", and InfoQ reported mixed community reaction. — [It's FOSS](https://news.itsfoss.com/fair-source); [The Register](https://www.theregister.com/2023/11/24/opinion_column); [InfoQ](https://www.infoq.com/news/2023/12/functional-source-license)
- PostHog's open-source hobby deploy is MIT. — [PostHog sunset blog](https://posthog.com/blog/sunsetting-helm-support-posthog)

### Inferences

- **Recommendation: AGPL-3.0 core plus an `ee/` directory under a proprietary "Clyra Enterprise License"** (source-visible, production use requires a key). Add a **CLA or DCO-plus-license-grant** so Clyra can dual-license contributions to the core. Without a CLA, selling the "AGPL exception" commercial license for core code isn't legally clean. AGPL deters hyperscaler resale, because a SaaS offering must publish its modifications. Most big clouds avoid AGPL, though it doesn't legally stop resale.
- If protecting against a well-funded competitor hosting Clyra as SaaS becomes the main worry, FSL is the fallback. It is more protective but loses the "open source" label, which is a key differentiator against Linear.
- The Elastic License and n8n's Sustainable Use License were not researched here. Both are source-available, non-OSI and restrict SaaS resale. They are generally more restrictive than FSL and have no future conversion to open source.

### Gaps

- I didn't fetch n8n's SUL text, the Elastic License v2 terms or Cal.com's current LICENSE (Cal.com has reportedly changed licensing over time, not verified). No data was collected comparing adoption or GitHub star growth under AGPL vs FSL.

---

## B2. Pricing benchmarks

### Takeaway

The market anchors around **$6–10 per user per month (team tier) and $13–19 (business tier)** billed annually, with custom-priced Enterprise. The free tier is limited either by **seats** (Plane: 12 users) or by **usage** (Linear: 250 issues, 2 teams, unlimited members). Plane charges the **same price for self-hosted and cloud**, has a **10-seat minimum on self-hosted commercial** and a **100-seat minimum on air-gapped**, as of April 2026.

### Cited Findings

| Product                       | Free                                                 | Team tier                                                                               | Business tier                                                                              | Enterprise                                                            | Source                                                                                                                                                                                                                                                                             |
| ----------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linear (cloud only)           | 250 issues, 2 teams, unlimited members               | Basic **$10**/user/mo annual (third-party trackers: $12 monthly)                        | Business **$16** annual ($18 monthly)                                                      | Custom, annual only; SAML, SCIM, audit log, SLA                       | [linear.app/pricing](https://linear.app/pricing.md); [pricingsaas history](https://pricingsaas.com/companies/linear?history=2)                                                                                                                                                     |
| Plane (cloud and self-hosted) | 12 users; Community Edition self-hosted is unlimited | Pro **$6** annual / $8 monthly                                                          | Business **$13** annual / $15 monthly                                                      | Enterprise Grid: custom; air-gapped has a 100-seat minimum            | [plane.so/pricing](https://plane.so/pricing.md); [Plane forum](https://forum.plane.so/t/new-seat-minimums-on-self-hosted-commercial-and-air-gapped-starting-april-24/96)                                                                                                           |
| Jira Cloud                    | (free tier exists, not verified here)                | Standard about **$9.05** at 100 users (rising to $9.70 from Oct 13, 2026 per one guide) | Premium about **$18.30** (to $19.60)                                                       | Enterprise custom                                                     | [Atlassian community thread](https://community.atlassian.com/forums/discussion/3284604/jira-pricing-how-much-does-jira-cost-in-2026); [eesel guide](https://www.eesel.ai/blog/jira-pricing-guide); third-party, conflicting with a $14.54 Premium figure seen on an Atlassian page |
| Mattermost                    | Free                                                 | Professional **$10**/user/mo                                                            | —                                                                                          | Enterprise / Enterprise Advanced: quote (third parties guess $20–30+) | [G2](https://www.g2.com/products/mattermost/pricing); [Capterra](https://www.capterra.com/p/170524/Mattermost/pricing/)                                                                                                                                                            |
| GitHub Copilot                | —                                                    | Business **$19**/user/mo, includes $19 of AI credits                                    | Enterprise **$39**                                                                         | —                                                                     | [GitHub blog](https://github.blog/?p=95572); [CloudZero](https://www.cloudzero.com/blog/github-copilot-enterprise-pricing/)                                                                                                                                                        |
| ClickUp                       | —                                                    | —                                                                                       | Business **$17**/user/mo annual (first tier with unlimited standard AI, from Oct 29, 2026) | —                                                                     | [Techpresso review](https://academy.techpresso.co/reviews/is-clickup-brain-worth-it) (secondary)                                                                                                                                                                                   |
| Documenso self-hosted         | Community: free, AGPL                                | Business Edition: fixed yearly license (price not public)                               | —                                                                                          | Enterprise: tailored, SLA, roadmap priority                           | [documenso.com/self-hosted](https://documenso.com/self-hosted)                                                                                                                                                                                                                     |

- Plane: guests are free at 5 per paid seat. Annual billing saves 25% on Pro and 13% on Business. Both tiers have a 14-day trial. — [plane.so/pricing](https://plane.so/pricing.md); [Plane Business page](https://plane.so/business)
- Atlassian **stopped selling Data Center to new customers on March 30, 2026**, with end of life on **March 28, 2029**. Jira self-hosting is going away, which pushes on-prem Jira shops toward alternatives. This is a major opening for a self-hostable tracker. — [Atlassian Data Center FAQ](https://www.atlassian.com/licensing/future-list-pricing/data-center-pricing/faqs); [titanapps](https://titanapps.io/blog/jira-licensing)
- Linear's pricing history: Business went $12 → $14 → $16, and Basic $8 → $10. — [pricingsaas history](https://pricingsaas.com/companies/linear?history=2); [SaaS Price Pulse](https://www.saaspricepulse.com/tools/linear)

### Inferences

- Suggested Clyra price points:
  - **Free**: Community self-hosted is unlimited. Cloud Free allows up to about 10 users or limited issues.
  - **Pro**: about $7–8/user/mo annual, which undercuts Linear Basic ($10) and sits near Plane Pro ($6).
  - **Business**: about $12–14/user/mo, with SAML, guests and advanced roles.
  - **Enterprise**: custom, starting around $20+/user/mo, with a minimum annual contract of roughly 50–100 seats. This mirrors Plane's 100-seat air-gapped minimum.
- Keep self-hosted price equal to cloud (Plane's approach), plus a 10-seat minimum on self-hosted paid tiers so small deals don't eat support cost.
- Primary go-to-market target: Jira Data Center refugees who must stay on-prem. They need a Jira importer, SAML/LDAP, an air-gapped bundle and audit logs.

### Gaps

- Not fetched: Outline, Cal.com, Zulip, YouTrack, GitLab per-seat prices (GitLab Premium/Ultimate), or Shortcut. Enterprise contract ranges (average ACV) aren't public for any of the comparables researched.

---

## B3. How AI features are monetized

### Takeaway

The market moved through 2026 from **per-seat AI add-ons** toward **AI bundled into plans with pooled monthly credits plus usage-based overage**. Atlassian Rovo, GitHub Copilot (usage-based since June 2026), Notion credits, Plane credits and ClickUp (bundled since Oct 2026) all follow this pattern. Linear includes its agent and MCP on all plans and meters heavy items (cloud coding agent, automations, Code Intelligence), with **BYOK** supported. For Clyra's "provide Claude usage on subscription" idea, the benchmark-aligned model is **included per-seat credits by tier, pooled at the workspace level, with metered overage, plus BYOK for self-hosted and air-gapped customers**.

### Cited Findings

- **Linear**: Linear Agent, the agent platform and MCP access are included on all plans. The cloud coding agent (**including BYOK**) and automations are **usage-based** on all plans. Triage Intelligence and Code Intelligence start at Business, and Code Intelligence is usage-based. No dollar amounts are published. — [linear.app/pricing](https://linear.app/pricing.md)
- **Plane**: AI credits are cloud-only. Pro includes **500 credits/seat/month**, Business **1,000/seat/month**. Agents draw from a separate workspace pool. There is a usage dashboard and per-agent limits on Business. Enterprise gets custom allocations. No per-credit price or overage is published. The Free tier has no AI. — [plane.so/pricing](https://plane.so/pricing.md)
- **Atlassian Rovo**: bundled into paid cloud plans with a **pooled monthly credit allowance**. A basic interaction costs 10 credits, and premium interactions cost variable amounts. **Overage is $0.01/credit from Dec 3, 2026.** Example: 100 users on Jira Premium plus Confluence Premium get 14,000 credits/month. Credits don't roll over. — [Atlassian: expanded usage-based pricing](https://www.atlassian.com/blog/company-news/expanded-usage-based-pricing); [Atlassian support: How Rovo credits work](https://support.atlassian.com/rovo/docs/rovo-usage-limits/); [TechTarget](https://www.techtarget.com/it-infrastructure/news/366622263/Atlassian-Rovo-pricing-shifts-amid-industry-AI-struggles)
- **Notion**: AI credits only on Business and Enterprise. Each Business member gets 1,500 Standard plus 500 Select credits/month. "Workers" (agents) are free in beta and will later consume credits. — [Breeze: Notion AI pricing 2026](https://www.breeze.pm/articles/notion-ai-pricing) (secondary, competitor-authored)
- **GitHub Copilot**: Business **$19/user/mo including $19 of monthly AI credits**. All plans moved to usage-based billing on June 1, 2026. The old $0.04/premium-request overage may be outdated (sources conflict). — [GitHub blog: Copilot moving to usage-based billing](https://github.blog/?p=95572); [The New Stack](https://thenewstack.io/github-copilot-token-billing/); [tech-insider](https://tech-insider.org/au/github-copilot-usage-based-billing-2026/)
- **ClickUp**: Brain was a **$9/user/mo add-on** (annual; $18 monthly) as of May 2026. From **Oct 29, 2026**, it is bundled in every plan, with Business ($17) as the first tier with unlimited standard models. — [Agiled ClickUp pricing](https://agiled.app/blog/clickup-pricing); [Techpresso](https://academy.techpresso.co/reviews/is-clickup-brain-worth-it) (both secondary)
- Credits aren't comparable across vendors even at similar per-1,000 prices. — [Mind the Product](https://www.mindtheproduct.com/why-atlassian-google-aws-and-zendesk-cant-agree-on-ai-pricing)

### Inferences

- For Clyra:
  - **Cloud**: included credits per seat (for example Pro 500, Business 1,500), pooled per workspace, with hard caps and admin budgets. Overage is priced at Claude API cost × roughly 1.3–2× margin.
  - **Self-hosted**: BYOK (bring your own Anthropic, Bedrock or Vertex key) is free in Community. Optionally, paid tiers include a "Clyra AI gateway" credit allotment through the license key for customers who want to avoid procurement for an LLM vendor.
  - **Air-gapped**: BYOK to a local or self-hosted model endpoint only.
- Reselling Claude under a subscription needs checking against Anthropic's commercial terms. This is a business/legal step for the founders, not verified here.

### Gaps

- None of the comparables publishes per-credit dollar costs except Atlassian ($0.01) and GitHub. No data on AI attach rates or AI revenue share for project-management tools.

---

## B4. Open-core revenue examples and metrics

### Takeaway

GitLab is the clearest public benchmark: **FY2026 (ended Jan 31, 2026) revenue was $955.2M, up 26%, ARR crossed $1B and free cash flow was $220M**. Growth is slowing and there is weakness in a price-sensitive cohort. I found no reliable 2025–2026 revenue figures for Mattermost, Cal.com, Plane or PostHog in this pass.

### Cited Findings

- GitLab FY2026: revenue **$955.2M (+26% YoY** vs $759.2M); **ARR above $1B; $220M free cash flow**; **10,682 customers with >$5K ARR (+8%)** and **1,456 with >$100K ARR (+18%)**. FY2027 guidance is $1,099–1,118M. Management flagged "continued weakness in the price-sensitive cohort", about 20% of ARR. — [GitLab press release, Mar 3, 2026](https://about.gitlab.com/press/releases/2026-03-03-gitlab-reports-fourth-quarter-fiscal-year-2026-financial-results/); [Business Wire](https://www.businesswire.com/news/home/20260303140705/en); [Proactive Investors](https://www.proactiveinvestors.com/companies/news/1088355/gitlab-shares-fall-on-weak-guidance-despite-q4-beat-1088355.html)
- Twenty has raised funding for an open-source Salesforce alternative and released "Twenty 2.0" (amounts not captured here). — [Yahoo Finance](https://finance.yahoo.com/news/twenty-building-open-source-alternative-160000198.html); [heise](https://heise.de/-11268835)
- PostHog, a counter-example: it stopped selling self-hosted licenses and concentrated on cloud, which suggests self-hosted paid tiers can be a distraction for a cloud-first company. — [PostHog blog](https://posthog.com/blog/sunsetting-helm-support-posthog)

### Inferences

- GitLab's numbers show that the open core with a paid self-managed EE model can scale to $1B ARR, with revenue concentrated in large accounts (1,456 customers over $100K). Enterprise and self-managed buyers drive the money, and small price-sensitive teams churn. Clyra's monetization should target mid-market and enterprise self-hosters (Jira DC refugees, regulated industries), not small teams.
- Plane's 2026 introduction of seat minimums (10 self-hosted, 100 air-gapped) suggests small self-hosted deals weren't economical for Plane.

### Gaps

- Not found: Mattermost revenue or ARR, PostHog 2025 revenue, Cal.com ARR, Plane revenue or funding totals. These would need targeted searches (press coverage, Sacra or Getlatka estimates, founders' public posts).
