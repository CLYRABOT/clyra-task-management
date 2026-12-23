# Competitive Landscape (excluding Linear and Plane), as of Dec 2026

Scope note: about 19 tool calls of research. Primary sources were used where reachable (vendor pricing pages, GitHub READMEs, Atlassian EOL pages, vendor changelogs). Shortcut, ClickUp, Asana, Notion, GitLab, Vikunja and Leantime were **not** researched in depth. See the Gaps sections.

## Q1. Who offers self-hosting, under what license, and how are paid self-hosted tiers priced and enforced?

### Takeaway

Self-hosted PM comes in three models. (a) Copyleft open core with a paid "Enterprise" token unlocking gated features (OpenProject, GPLv3). (b) Proprietary self-hosted with a free seat cap and paid user packs (YouTrack, Jira Data Center, which is being retired). (c) Source-available licenses that are "free inside your org, restricted for hosting/embedding" (Multica). The most-starred OSS "Linear alternative", Huly, has frozen its upstream repo and shut down its hosted service. That leaves a real opening.

### Cited Findings

**Huly (hcengineering/platform)**

- The upstream README now says the repository is **frozen and "no longer actively maintained"**. **Hosted Huly has shut down.** Users are pointed to self-hosting (the `huly-selfhost` Docker project) or other hosts, plus a backup and restore guide. — [Huly README](https://raw.githubusercontent.com/hcengineering/platform/develop/README.md)
- Forks quote the shutdown notice: the hosted service was discontinued "because its hosting is no longer being funded", with shutdown on "July 20" (year not stated in what I saw; probably 2025 or 2026). Community development has moved to the fork **Platform-Collective/platform (EPL-2.0)**. — [hcengineering/platform GitHub](https://github.com/hcengineering/platform); [MichaelUray fork](https://github.com/MichaelUray/huly-platform); [aibrew blog](https://www.aibrew.io/blog/macro-workspace-vs-huly)
- License: EPL-2.0 (weak copyleft). — [Railway listing](https://railway.com/deploy/huly); [OpenAlternative](https://openalternative.co/huly)
- Stars: aggregator snapshots range from about 20.7k to about 28.2k. — [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Fhcengineering%2Fplatform); [OpenAlternative](https://openalternative.co/huly)
- Stack per README: TypeScript, Svelte, Node.js 20, Rush monorepo, webpack, MongoDB, Elasticsearch, MinIO, Docker Compose. Local installs cannot send email out of the box. — [Huly README](https://raw.githubusercontent.com/hcengineering/platform/develop/README.md)

**OpenProject (GPLv3, Germany)**

- The Community edition is free, GPLv3, self-hostable, with no user limit. — [Capterra/aggregated](https://www.capterra.com/p/152761/OpenProject/pricing/); [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- Enterprise tiers, priced per user per month and available for both Cloud and On-prem:

  | Tier         | Price  | Minimum users |
  | ------------ | ------ | ------------- |
  | Basic        | €5.95  | 25            |
  | Professional | €10.95 | 25            |
  | Premium      | €15.95 | 100           |
  | Corporate    | quote  | 250           |

  Seats are sold in increments of 5. BIM is +€1/user. Multi-year terms get free months (5-year term = 15 months free). Monthly billing (+€1/user) is only offered for Cloud Basic. — [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- Features gated to Enterprise:
  - SSO (SAML, OIDC, CAS, Kerberos, Okta), LDAP group sync, SCIM
  - Hierarchy and weighted custom fields, custom actions, configurable forms
  - Portfolio and resource management, team planner, full baselines
  - Multiple active sprints and full sprint reports
  - Internal comments, custom theming/logo, external user sharing
  - **AI text assistant** (proofread, rewrite, summarize)
  - OneDrive/SharePoint, XWiki and openDesk integrations

  An MCP server also appears in the feature table, tier unclear. Git/SVN repositories and ClamAV scanning are on-prem only. — [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- Public-sector signals: "Public Money, Public Code" positioning, openDesk integration (the German sovereign workplace suite), EVB-IT (German public procurement) contract support, Stadt Köln listed as a customer. — [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- Conflicting third-party price: TrustRadius lists "€357/year for 5 users" on-prem, which contradicts the official 25-user minimum. Treat as stale. — [TrustRadius](https://www.trustradius.com/products/openproject/pricing)

**YouTrack (JetBrains, proprietary, Cloud and Server)**

- YouTrack Server is **free for up to 10 users and 3 helpdesk agents**. — [JetBrains help: license](https://www.jetbrains.com/help/youtrack/server/manage-youtrack-server-license.html); [YouTrack Server page](https://www.jetbrains.com/youtrack/server/)
- Licensing model changed: perpetual licenses apply only to purchases before **June 23, 2026**. After that it moves to **annual user-pack subscriptions** (subscription agreement v16.0). — [JetBrains help](https://www.jetbrains.com/help/youtrack/server/manage-youtrack-server-license.html); [Subscription PDF](https://www.jetbrains.com/legal/docs/youtrack/subscription/16/16.pdf)
- A JetBrains sales notice lists Server user packs at 15 users for $900 new ($450 to extend) and 25 users for $1,500 ($750 to extend). Price changes took effect Oct 1, 2025. Third-party prices (Capterra, ONES) conflict with these. — [JetBrains sales](https://sales.jetbrains.com/hc/en-gb/articles/28382529526162-Changes-to-YouTrack-Server-subscriptions-prices); [YouTrack blog](https://blog.jetbrains.com/youtrack/2025/06/new-youtrack-prices-starting-from-october-2025/)

**Jira (Atlassian)**

- Server ended in Feb 2024 (from the brief; not re-verified here). **Data Center is now also being retired:**
  - Dec 16, 2025: no new DC Marketplace app submissions
  - Mar 30, 2026: no new DC sales to new customers
  - Mar 30, 2028: no sales to existing customers
  - **Mar 28, 2029: end of life.** Support ends and licenses expire.

  The EOL covers Jira Software, JSM and Confluence DC. Bitbucket, Bamboo and Jira Align are excluded. — [Atlassian DC EOL](https://www.atlassian.com/licensing/data-center-end-of-life); [Atlassian Ascend](https://www.atlassian.com/blog/announcements/atlassian-ascend)
- So, as of late 2026, **Atlassian has no self-hosted Jira for new customers**.

**Multica (multica-ai/multica) — the new breakout**

- About **61.4k GitHub stars**, the largest of any repo in this space. Described as an agent-native, Linear-shaped workspace. — [GitHub](https://github.com/multica-ai/multica)
- License: "Multica License", which is Apache-2.0 text plus extra conditions on **hosted services, commercial embedding and branding**. Self-hosting "for use inside your organization is free". — [GitHub](https://github.com/multica-ai/multica)
- Stack:
  - Go backend (Chi, sqlc, gorilla/websocket)
  - PostgreSQL 17 (pgcrypto, pg_trgm)
  - Next.js 16 web, Electron desktop, Expo/React Native mobile
  - Docker Compose or Helm, one-line install from GHCR images

  There is also a hosted cloud at multica.ai. — [GitHub](https://github.com/multica-ai/multica)

**Kan.bn**

- AGPLv3. About 3.4k stars (org page snapshot). Self-host or cloud. Trello import. — [kanbn/kan README](https://raw.githubusercontent.com/kanbn/kan/main/README.md); [GitHub org](https://www.github.com/kanbn); [HN launch](https://news.ycombinator.com/item?id=44157177)

**Taiga / Tenzu**

- Taiga 6 was handed to Taiga Cloud Services (SaaS and private cloud). The successor (TaigaNext, renamed **Tenzu**) went to BIRU, a French worker co-op, with its first stable release in **Sept 2025**. Kaleidos now builds only Penpot. Tenzu is NLnet-funded and had a FOSDEM 2026 talk on sustainability. — [Taiga community: Tenzu](https://community.taiga.io/t/launching-tenzu-taiganext-new-identity/3940); [State of Taiga](https://community.taiga.io/t/state-of-taiga-as-a-whole/3831); [NLnet](https://nlnet.nl/project/Tenzu/); [FOSDEM 2026](https://fosdem.org/2026/schedule/event/taiga_tenzu_and_the_small_story_of_sustainability_in_opensource)

### Inferences

- Enforcement in this market is mostly **feature gating plus an honor-system license key**, not DRM. OpenProject's Enterprise token, YouTrack's seat cap, and Multica's legal restrictions on reselling as a hosted service all follow this. Clyra could follow suit: an open core with SSO/SCIM, audit, portfolio and advanced AI behind a signed offline license file (air-gap friendly).
- OpenProject's 25-user minimum (about €1,785/yr at Basic) leaves the **small-team self-hosted segment underserved by paid support**. YouTrack's free 10-user tier targets exactly that segment.
- Multica's license (open-ish, but blocks competing SaaS) is the 2026 template for VC-backed OSS. It is the same "fair source" pattern as Sentry and others.

### Gaps

- No live, verified star counts or commit cadence for Huly forks (Platform-Collective), Vikunja, Leantime or Tenzu.
- Vikunja (believed AGPLv3, Go+Vue) and Leantime (believed AGPLv3, PHP) were not verified in this session.
- GitLab self-managed tiers (Free/Premium/Ultimate; epics need Premium+) were not verified here.
- Shortcut, ClickUp, Asana and Notion pricing were not fetched. All are SaaS-only, with no self-hosting, as far as is known (unverified here).
- Jira Cloud per-seat prices were not retrieved; Atlassian's pricing page defers to its licensing site.

## Q2. What is the market demand signal for self-hosted PM tools?

### Takeaway

The strongest signal is structural. Atlassian is forcing every Jira Data Center customer to migrate by March 2029 and has stopped selling DC to new customers since March 2026. That creates a large, deadline-driven pool of on-prem buyers who don't want the cloud. EU sovereignty (openDesk, EVB-IT procurement, NLnet funding) is a second, policy-driven signal.

### Cited Findings

- Atlassian DC timeline: new-customer sales ended Mar 30, 2026; existing customers can buy until Mar 30, 2028; EOL is Mar 28, 2029. — [Atlassian DC EOL](https://www.atlassian.com/licensing/data-center-end-of-life); [Atlassian Ascend](https://www.atlassian.com/ascend)
- Community backlash: customers on Atlassian's forum cite a 2022 Atlassian statement that there were "no plans to end Data Center" and call the reversal a broken promise. — ["Good-Bye Data Center" thread](https://community.atlassian.com/forums/Data-Center-discussions/Good-Bye-Data-Center/m-p/3107016)
- Atlassian is monetizing AI on Cloud:
  - Rovo is included only on paid Jira Cloud plans (25/70/150 credits per user per month on Standard/Premium/Enterprise, pooled per org).
  - Typical prompts cost 10–25 credits.
  - Usage-based billing for overages starts **Dec 3, 2026**.
  - The Free plan has no Rovo.

  — [Rovo pricing](https://www.atlassian.com/en/software/rovo/pricing); [How Rovo credits work](https://support.atlassian.com/rovo/docs/rovo-usage-limits/); [Usage-based pricing](https://www.atlassian.com/licensing/usage-based-pricing)
- EU and public-sector demand is visible in OpenProject's positioning: openDesk integration, EVB-IT contracts, "Public Money, Public Code", municipal customers such as Köln. — [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- Tenzu is funded by NLnet (EU NGI-style public open-source funding) and listed in "European purpose" directories. — [NLnet Tenzu](https://nlnet.nl/project/Tenzu/); [europeanpurpose.com](https://europeanpurpose.com/tool/tenzu)
- Organizations are still adopting the frozen Huly community edition as an internal base. Example: a public GitHub issue titled "Decision: adopt Huly (community version) as base for internal system". — [DXBMARK issue](https://github.com/DXBMARK/platform/issues/2)

### Inferences

- The Jira DC to Cloud forced migration is the **single best wedge for Clyra's self-hosted enterprise tier**. A first-class Jira DC importer (issues, workflows, custom fields, users, attachments) plus an "AI that runs inside your network" story is a direct answer to "we can't go to Atlassian Cloud and Rovo".
- Rovo's credit metering, billed from Dec 2026, creates an opening for "flat-price AI" or "bring your own model/subscription". This matches the founder's idea of offering Claude usage via subscription.

### Gaps

- No quantitative data found on the number of Jira DC customers or migration intent surveys. Atlassian's investor materials could provide this; not fetched.
- No r/selfhosted or HN sentiment quantified in this session.
- Air-gapped defense and regulated-industry demand (FedRAMP, ITAR, BSI C5) was not researched with sources.

## Q3. What failed, and why?

### Takeaway

Height, the most "AI-native PM" product before 2025, shut down despite about $18M in funding. Hosted Huly shut down because its hosting was no longer funded. Mattermost Boards/Focalboard was put into maintenance mode. Taiga's original company walked away. The pattern is that sustaining a broad PM product without a monetization engine is hard. "AI-native" alone was not enough of a moat in 2025.

### Cited Findings

- **Height:**
  - Shutdown announced March 2025 by CEO Michael Villar.
  - Service ended **Sept 24, 2025**, after about 3.5 years of public availability.
  - Positioned as an "autonomous project collaboration tool" with an "embedded AI engine".
  - No specific reason was given publicly; the decision was called "particularly challenging".

  — [AlternativeTo news](https://alternativeto.net/news/2025/3/height-project-management-tool-to-shut-down-by-september-2025/)
- Height's funding was about $18.3M; it was founded in 2018; no acquirer. Competitors Shortcut and Dart offered 6 months free to Height refugees. — [Gappsy profile](https://gappsy.com/tools/height/); [Shortcut Height import](https://www.shortcut.com/import/height); [Dart](https://dartai.com/blog/height-alternative-try-dart-free-for-6-months) (secondary or vendor sources)
- **Focalboard / Mattermost Boards:**
  - From Sept 15, 2023, Mattermost staff stopped reviewing or merging PRs. The Boards plugin went into maintenance mode (security fixes and Enterprise-reported bugs only).
  - It was removed from the in-product marketplace. Mattermost plans to replace it with native task management built on "message properties".
  - Standalone Focalboard became community-supported (repo split Aug 28, 2024). A community fork ("fossys-boards") claims to have revived it.

  — [Mattermost support](https://support.mattermost.com/hc/en-us/articles/19614000831252-Boards-Plugin-in-Maintenance-Mode); [focalboard issue #5038](https://github.com/mattermost-community/focalboard/issues/5038); [Mattermost forum](https://forum.mattermost.com/t/whats-next-for-mattermost-boards/22446); [fossys-boards](https://fossys-boards.pages.dev/blog/why-we-revived-focalboard)
- **Huly:** hosted service shut down due to lack of hosting funding; upstream repo frozen. — [Huly README](https://raw.githubusercontent.com/hcengineering/platform/develop/README.md); [fork quoting notice](https://github.com/MichaelUray/huly-platform)
- **Taiga:** Kaleidos exited to focus on Penpot. The product was split between a SaaS operator (Taiga 6) and a co-op (Tenzu). — [Taiga community](https://community.taiga.io/t/state-of-taiga-as-a-whole/3831); [FOSDEM 2026](https://fosdem.org/2026/schedule/event/taiga_tenzu_and_the_small_story_of_sustainability_in_opensource)

### Inferences

Lessons for Clyra:

1. **Height:** AI features alone don't create switching costs. The core tracker must be best-in-class (speed, keyboard UX, reliability), and AI must be priced so that LLM costs don't sink gross margin.
2. **Huly:** "all-in-one" (chat, docs, video, HR, PM) spread a small team too thin and created heavy infrastructure (Mongo, Elastic, MinIO, and more). A free hosted tier with no revenue path is a liability. Keep scope focused and the self-host footprint small (for example, Postgres-only, as Multica does).
3. **Focalboard:** a PM tool as a side feature of a chat company gets deprioritized. Being PM-focused is an advantage.
4. **Taiga:** OSS PM needs a durable business model (paid enterprise self-hosted plus cloud) from day one.
5. Shutdowns create migration windows. Height's six-month notice was immediately exploited by Shortcut and Dart with importers. Clyra should ship importers (Jira, Linear, Huly, Height-format CSV) early.

### Gaps

- No primary source (Height's own blog post) found for Height's shutdown reasons. Funding figure is from a secondary profile.
- Exact year of Huly's "July 20" hosted shutdown not confirmed from a dated primary source.

## Q4. What gaps exist that a new entrant could own? (including the "good enough" threat and AI features)

### Takeaway

There is no maintained, well-funded, Linear-quality, self-hostable tracker with first-class AI that can run on-prem. Huly is frozen, OpenProject is enterprise/PMO-styled, YouTrack is proprietary, Jira DC is dying, and Plane is covered elsewhere. Multica (61k stars) proves explosive demand for "agents as teammates on a Linear-like board". It delegates execution to local agent CLIs and is still young. GitHub Issues keeps getting "good enough" for dev-only teams.

### Cited Findings

- **GitHub "good enough" threat:** sub-issues (up to 8 levels, 100 per parent), issue types (up to 25 per org), advanced search and higher Projects limits went GA in **April 2025**. A hierarchy view in Projects went GA **Mar 19, 2026**. — [GitHub changelog Apr 2025](https://github.blog/changelog/2025-04-09-evolving-github-issues-and-projects/); [Hierarchy view GA](https://github.blog/changelog/2026-03-19-hierarchy-view-in-github-projects-is-now-generally-available/); [InfoQ](https://www.infoq.com/news/2025/04/github-subissues-journey)
- **Multica's AI model:**
  - Agents are assignable like colleagues and can be @-mentioned.
  - "Autopilots" for scheduled work, "Squads" with agent leads that delegate.
  - Review gates before work reaches main; execution logs and retries.
  - Supports 31 agent CLIs, including Claude Code, Codex, Cursor Agent and Antigravity.
  - Agent execution runs on the user's own machines and CLIs; Multica does not make LLM calls itself.

  — [GitHub](https://github.com/multica-ai/multica); [DEV deep dive](https://dev.to/truongpx396/multica-deep-dive-how-to-build-a-managed-agents-platform-54l2)
- **OpenProject AI** is a gated Enterprise add-on (text assistant); an MCP server is listed. — [OpenProject pricing](https://www.openproject.org/pricing/?go_to_locale=en)
- **Jira AI (Rovo)** is cloud-only and credit-metered. — [Rovo pricing](https://www.atlassian.com/en/software/rovo/pricing)

### Inferences

Opportunities Clyra could own:

1. **Self-hosted plus AI that works on-prem.** Bring your own key or model (Claude via subscription, plus local/OpenAI-compatible endpoints for air-gapped installs). Neither Rovo (cloud-only) nor Multica (requires local agent CLIs) cleanly covers "the AI runs inside our VPC and is governed by admins".
2. **Jira DC exodus tooling.** A high-fidelity importer, Jira-like workflow and permission parity where enterprises need it, and a Linear-grade UX. The 2026–2029 window is time-bound.
3. **Agent-as-assignee done with governance:** audit logs, cost caps per workspace, approval gates, and a clear "AI credits included" price, in contrast to Rovo's metering.
4. **Lean ops footprint.** One Postgres (plus optional object storage), Helm and Compose, an offline license file. This contrasts with Huly's Mongo, Elastic and MinIO sprawl. (Inferred from the Huly and Multica stacks cited above.)
5. **Sustainable licensing from day one.** Consider an AGPL core or a fair-source license (Multica-style hosted-service restriction) plus a paid Enterprise edition: SSO/SCIM, audit, portfolio, advanced AI, support SLA. Avoid OpenProject's 25-seat minimum to win small teams.
6. **Deep GitHub/GitLab sync,** to neutralize the "GitHub Issues is good enough" objection rather than compete with it.

Competitive risk: Multica's momentum (61k stars) means the "agents on a Linear board" narrative is already crowded in 2026. Clyra must differentiate on tracker quality, enterprise self-hosting, and governed AI, not on "agents can be assignees" alone.

### Gaps

- Shortcut, ClickUp, Asana and Notion AI features and pricing were not verified this session.
- GitLab epics/issues tiering and GitLab Duo AI on self-managed were not verified.
- GitHub trending data for other 2025–2026 Linear clones beyond Multica and Kan.bn was not collected systematically.
- No customer-interview or survey data on willingness to pay for self-hosted AI PM.
