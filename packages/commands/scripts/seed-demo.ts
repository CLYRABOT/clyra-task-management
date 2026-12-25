/**
 * Fills a workspace with a large, realistic demo data set: teammates, teams, labels, projects with
 * milestones and updates, initiatives, cycles, and well over a thousand issues with sub-issues,
 * relations and comments. Every write goes through the command layer, like the app's own.
 *
 * The one exception is each teammate's user + principal row, which Better Auth creates at sign-up
 * in the real app; the seed makes those directly, then the teammate joins through an invitation.
 * Teammates get no password, so nobody can sign in as them.
 *
 *   node --env-file=../../.env scripts/seed-demo.ts --email owner@example.com [--issues 1200] [--force]
 *
 * Repeatable: teammates, teams and labels are reused by email, key and name. Issues are always
 * added, so it refuses a workspace that already has many unless --force is given.
 */
import { createDb, schema } from "@clyra/db";
import { newId, type Priority } from "@clyra/domain";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  acceptInvitation,
  addTeamMember,
  type CommandContext,
  createComment,
  createInitiative,
  createIssue,
  createIssueRelation,
  createLabel,
  createProject,
  createProjectUpdate,
  createTeam,
  inviteMembers,
  updateCycleSettings,
} from "../src/index.ts";

/* ----------------------------------- args ---------------------------------- */

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const ownerEmail = arg("email");
const ISSUE_TARGET = Number(arg("issues") ?? 1200);
const force = args.includes("--force");
if (!ownerEmail) {
  console.error("Usage: seed-demo.ts --email <owner email> [--issues 1200] [--force]");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1", "postgres", "db"].includes(host)) {
  console.error(`Refusing to seed a non-local database (${host}).`);
  process.exit(1);
}

/* -------------------------------- randomness ------------------------------- */

// Seeded, so a run is reproducible.
let seed = 20261225;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const chance = (p: number) => rand() < p;
function weighted<T>(entries: [T, number][]): T {
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of entries) {
    r -= w;
    if (r <= 0) return v;
  }
  return entries[entries.length - 1]?.[0] as T;
}
function sample<T>(xs: readonly T[], n: number): T[] {
  const copy = [...xs];
  const out: T[] = [];
  while (out.length < n && copy.length)
    out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0] as T);
  return out;
}
const today = new Date();
const isoDay = (offsetDays: number) =>
  new Date(today.getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const doc = (...paragraphs: string[]) => ({
  type: "doc" as const,
  content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
});

/* ---------------------------------- data ----------------------------------- */

const PEOPLE = [
  ["Amelia Chen", "admin"],
  ["Lucas Ferreira", "member"],
  ["Priya Raman", "admin"],
  ["Noah Becker", "member"],
  ["Sofia Rossi", "member"],
  ["Mateo Alvarez", "member"],
  ["Hannah Kim", "member"],
  ["Oliver Novak", "member"],
  ["Aisha Okafor", "member"],
  ["Ethan Walsh", "member"],
  ["Yuki Tanaka", "member"],
  ["Leila Haddad", "member"],
  ["Jonas Lindqvist", "member"],
  ["Camila Duarte", "member"],
  ["Daniel Petrov", "member"],
  ["Grace Mensah", "guest"],
] as const;

const TEAMS = [
  { key: "ENG", name: "Engineering", icon: null, color: "#5e6ad2" },
  { key: "DES", name: "Design", icon: "🎨", color: "#f2994a" },
  { key: "PRD", name: "Product", icon: "🧭", color: "#26b5ce" },
  { key: "MOB", name: "Mobile", icon: "📱", color: "#bb87fc" },
  { key: "INF", name: "Infrastructure", icon: "🛠️", color: "#4cb782" },
  { key: "GRO", name: "Growth", icon: "📈", color: "#eb5757" },
] as const;
type TeamKey = (typeof TEAMS)[number]["key"];

/** Which teammates (by index into PEOPLE) sit on each team; the owner joins every team. */
const ROSTER: Record<TeamKey, number[]> = {
  ENG: [0, 1, 3, 5, 7, 9, 12, 14],
  DES: [4, 6, 10, 13],
  PRD: [2, 4, 8, 11],
  MOB: [1, 6, 9, 12],
  INF: [3, 7, 14, 0],
  GRO: [8, 11, 13, 2, 10],
};

const LABELS: { name: string; color: string; group?: string }[] = [
  { name: "Bug", color: "#eb5757" },
  { name: "Feature", color: "#bb87fc" },
  { name: "Improvement", color: "#4ea7fc" },
  { name: "Tech debt", color: "#f2994a" },
  { name: "Security", color: "#e5484d" },
  { name: "Performance", color: "#26b5ce" },
  { name: "Documentation", color: "#95a2b3" },
  { name: "Customer request", color: "#4cb782" },
  { name: "Area", color: "#6b7280", group: "" },
  { name: "Frontend", color: "#5e6ad2", group: "Area" },
  { name: "Backend", color: "#0ea5e9", group: "Area" },
  { name: "API", color: "#14b8a6", group: "Area" },
  { name: "Database", color: "#a855f7", group: "Area" },
  { name: "Platform", color: "#6b7280", group: "" },
  { name: "iOS", color: "#111827", group: "Platform" },
  { name: "Android", color: "#22c55e", group: "Platform" },
  { name: "Web", color: "#3b82f6", group: "Platform" },
];

/** Title building blocks per team: specific titles first, then combinations for volume. */
const TITLES: Record<TeamKey, { fixed: string[]; verbs: string[]; things: string[] }> = {
  ENG: {
    fixed: [
      "Login redirect loops when the session cookie expires",
      "Search results flicker while typing fast",
      "Rate limit the public API per token",
      "Migrate background jobs to pg-boss v12",
      "Issue list freezes with 5k+ rows",
      "Keyboard shortcuts fire inside the comment editor",
      "Webhook retries send duplicate payloads",
      "Timezone drift in due date reminders",
      "Attachments over 25 MB fail silently",
      "Paginate the audit log endpoint",
      "Add optimistic updates for label changes",
      "N+1 queries on the project overview",
      "Dark mode contrast on disabled buttons",
      "Sync reconnect storms after deploy",
      "Remove the legacy REST v0 endpoints",
      "Markdown tables lose alignment on paste",
      "Debounce presence updates in the editor",
      "Flaky e2e test for invitation emails",
      "Upgrade to TypeScript 6 strict flags",
      "Memory leak in the WebSocket hub",
    ],
    verbs: [
      "Refactor",
      "Fix",
      "Add tests for",
      "Speed up",
      "Clean up",
      "Add telemetry to",
      "Harden",
      "Document",
    ],
    things: [
      "the sync outbox",
      "issue history writes",
      "the command error mapper",
      "label merge",
      "cycle rollover",
      "the notification fan-out",
      "the search index",
      "session refresh",
      "the rich text converter",
      "API key scopes",
      "the attachment uploader",
      "workflow state ordering",
      "the favorites sidebar",
      "project progress counts",
      "the bootstrap stream",
    ],
  },
  DES: {
    fixed: [
      "Refresh the empty states illustrations",
      "Design the onboarding checklist",
      "Icon set audit: replace mixed stroke widths",
      "Board card density options",
      "Command menu visual polish",
      "Define motion guidelines for panels",
      "Accessible focus rings across components",
      "New project status glyphs",
      "Settings navigation redesign",
      "Mobile issue detail layout",
      "Color tokens for charts",
      "Inbox triage interactions",
    ],
    verbs: ["Explore", "Prototype", "Polish", "Spec", "Usability test", "Redesign", "Audit"],
    things: [
      "the issue composer",
      "the filter bar",
      "project timelines",
      "the roadmap view",
      "dark mode surfaces",
      "the avatar stack",
      "date pickers",
      "the sidebar sections",
      "toast notifications",
      "the insights panel",
      "keyboard shortcut help",
    ],
  },
  PRD: {
    fixed: [
      "Write PRD for saved views",
      "Customer interviews: enterprise onboarding",
      "Define success metrics for cycles",
      "Pricing page experiment brief",
      "Competitive teardown: roadmap tools",
      "Q1 planning: theme candidates",
      "Beta program for the mobile app",
      "Feedback triage process",
      "Release notes for December",
      "SLA requirements from top accounts",
    ],
    verbs: [
      "Scope",
      "Validate",
      "Research",
      "Prioritize",
      "Write brief for",
      "Gather feedback on",
      "Plan rollout of",
    ],
    things: [
      "issue templates",
      "SAML single sign-on",
      "time tracking",
      "customer requests",
      "guest access",
      "project updates",
      "recurring issues",
      "the public API",
      "Slack integration",
      "GitHub sync",
    ],
  },
  MOB: {
    fixed: [
      "Push notifications arrive twice on Android",
      "Offline mode for the issue list",
      "Swipe actions on inbox rows",
      "Crash when rotating on the issue page",
      "Deep links open the wrong workspace",
      "Biometric unlock",
      "Reduce cold start time below 1s",
      "Share sheet: create issue from screenshot",
      "Widgets for My issues",
    ],
    verbs: ["Fix", "Implement", "Optimize", "Add analytics to", "Support", "Test"],
    things: [
      "pull to refresh",
      "the comment composer",
      "image uploads",
      "background sync",
      "tablet layouts",
      "haptics",
      "accessibility labels",
      "the login flow",
      "notification settings",
    ],
  },
  INF: {
    fixed: [
      "Postgres 18 upgrade",
      "Point-in-time recovery drill",
      "Move Valkey to a managed cluster",
      "Alerting for job queue depth",
      "Rotate the session signing key",
      "Terraform the staging environment",
      "Cut Docker image size by half",
      "Read replica for reporting queries",
      "SOC 2 evidence collection",
      "Blue/green deploys for the web role",
    ],
    verbs: ["Automate", "Monitor", "Scale", "Harden", "Back up", "Cost-optimize", "Upgrade"],
    things: [
      "the worker fleet",
      "log retention",
      "TLS certificates",
      "the CDN config",
      "database vacuuming",
      "the CI runners",
      "secrets management",
      "object storage",
      "the metrics pipeline",
    ],
  },
  GRO: {
    fixed: [
      "Signup funnel drop-off at workspace step",
      "A/B test: annual plan default",
      "Referral program v1",
      "Lifecycle email: day 3 nudge",
      "Import from Jira wizard",
      "Template gallery landing page",
      "Activation metric dashboard",
      "SEO for public roadmaps",
    ],
    verbs: ["Experiment with", "Launch", "Measure", "Improve", "Localize", "Instrument"],
    things: [
      "the pricing page",
      "trial reminders",
      "onboarding emails",
      "the invite flow",
      "the changelog page",
      "in-app tips",
      "the docs site",
    ],
  },
};

const COMMENTS = [
  "I can reproduce this on the latest build.",
  "Looks good to me, shipping behind a flag first.",
  "Can we split this into two smaller issues?",
  "Added a screenshot in the description.",
  "This is blocked until the API change lands.",
  "Picked this up, should have a PR today.",
  "Customer reported this again this morning.",
  "Do we have metrics on how often this happens?",
  "I think this is a duplicate, linking it.",
  "Moved to next cycle, we ran out of time.",
  "Design is ready for review.",
  "Tested on Safari and Firefox, works now.",
  "Let's pair on this tomorrow.",
  "PR is up, would love a second pair of eyes.",
  "Closing the loop: deployed to production.",
];

const PROJECTS: {
  name: string;
  teams: TeamKey[];
  status: "backlog" | "planned" | "started" | "paused" | "completed" | "canceled";
  icon: string;
  color: string;
  summary: string;
  milestones: string[];
}[] = [
  {
    name: "Saved views",
    teams: ["ENG", "DES", "PRD"],
    status: "started",
    icon: "icon:layers",
    color: "#5e6ad2",
    summary: "Save, share and pin filtered issue views.",
    milestones: ["Spec", "Private views", "Shared views", "GA"],
  },
  {
    name: "Mobile app 2.0",
    teams: ["MOB", "DES"],
    status: "started",
    icon: "icon:smartphone",
    color: "#bb87fc",
    summary: "A rebuilt mobile app with offline support.",
    milestones: ["Alpha", "Beta", "App Store launch"],
  },
  {
    name: "Enterprise SSO",
    teams: ["ENG", "INF"],
    status: "planned",
    icon: "icon:shield",
    color: "#e5484d",
    summary: "SAML and SCIM for enterprise workspaces.",
    milestones: ["SAML", "SCIM", "Docs"],
  },
  {
    name: "Postgres 18 migration",
    teams: ["INF"],
    status: "started",
    icon: "icon:database",
    color: "#4cb782",
    summary: "Upgrade the primary and replicas with zero downtime.",
    milestones: ["Staging", "Replica", "Primary cutover"],
  },
  {
    name: "Onboarding revamp",
    teams: ["GRO", "DES", "PRD"],
    status: "started",
    icon: "icon:rocket",
    color: "#eb5757",
    summary: "Get new teams to their first cycle in a day.",
    milestones: ["Research", "New checklist", "Experiment"],
  },
  {
    name: "Public API v1",
    teams: ["ENG", "PRD"],
    status: "planned",
    icon: "icon:code",
    color: "#14b8a6",
    summary: "A stable, documented REST API with tokens.",
    milestones: ["Design review", "Beta keys", "v1 release"],
  },
  {
    name: "Design system 3",
    teams: ["DES", "ENG"],
    status: "started",
    icon: "icon:palette",
    color: "#f2994a",
    summary: "New tokens, components and motion.",
    milestones: ["Tokens", "Core components", "Migration"],
  },
  {
    name: "Insights & reporting",
    teams: ["ENG", "PRD"],
    status: "backlog",
    icon: "icon:target",
    color: "#26b5ce",
    summary: "Charts and exports for issue data.",
    milestones: ["Prototype", "Beta"],
  },
  {
    name: "Jira importer",
    teams: ["GRO", "ENG"],
    status: "completed",
    icon: "icon:truck",
    color: "#3b82f6",
    summary: "Bring projects over from Jira in minutes.",
    milestones: ["Mapping", "Launch"],
  },
  {
    name: "Cost reduction Q4",
    teams: ["INF"],
    status: "completed",
    icon: "icon:leaf",
    color: "#22c55e",
    summary: "Cut infrastructure spend by 25%.",
    milestones: ["Audit", "Rightsizing"],
  },
  {
    name: "Notifications overhaul",
    teams: ["ENG", "MOB", "DES"],
    status: "paused",
    icon: "icon:megaphone",
    color: "#f59e0b",
    summary: "Smarter inbox, digests and channels.",
    milestones: ["Inbox", "Digests"],
  },
  {
    name: "Referral program",
    teams: ["GRO"],
    status: "canceled",
    icon: "icon:gift",
    color: "#ec4899",
    summary: "Reward teams that invite other teams.",
    milestones: ["v1"],
  },
];

const INITIATIVES = [
  {
    name: "Win enterprise deals",
    status: "active",
    projects: ["Enterprise SSO", "Public API v1", "Insights & reporting"],
  },
  {
    name: "Delightful first week",
    status: "active",
    projects: ["Onboarding revamp", "Design system 3", "Jira importer"],
  },
  {
    name: "Mobile everywhere",
    status: "planned",
    projects: ["Mobile app 2.0", "Notifications overhaul"],
  },
  {
    name: "Reliable at scale",
    status: "active",
    projects: ["Postgres 18 migration", "Cost reduction Q4"],
  },
] as const;

/* ---------------------------------- run ------------------------------------ */

const { db, pool } = createDb(url);
const as = (principalId: string): CommandContext => ({ db, principalId });

async function main() {
  const [owner] = await db
    .select({ id: schema.user.id, name: schema.user.name })
    .from(schema.user)
    .where(eq(schema.user.email, ownerEmail as string));
  if (!owner) throw new Error(`No user with email ${ownerEmail}`);
  const [membership] = await db
    .select({ ws: schema.member.workspaceId })
    .from(schema.member)
    .where(and(eq(schema.member.principalId, owner.id), eq(schema.member.role, "owner")));
  if (!membership) throw new Error(`${ownerEmail} owns no workspace`);
  const ws = membership.ws;
  const existing = await db
    .select({ id: schema.issue.id })
    .from(schema.issue)
    .where(and(eq(schema.issue.workspaceId, ws), isNull(schema.issue.deletedAt)));
  if (existing.length > 300 && !force) {
    throw new Error(
      `The workspace already has ${existing.length} issues; pass --force to add more.`,
    );
  }
  const ownerCtx = as(owner.id);
  console.log(`Seeding workspace ${ws} as ${owner.name}`);

  /* Teams */
  const teams = new Map<TeamKey, string>();
  for (const t of TEAMS) {
    const [found] = await db
      .select({ id: schema.team.id })
      .from(schema.team)
      .where(
        and(
          eq(schema.team.workspaceId, ws),
          eq(schema.team.key, t.key),
          isNull(schema.team.deletedAt),
        ),
      );
    const id =
      found?.id ??
      (await createTeam(ownerCtx, ws, { name: t.name, key: t.key, icon: t.icon, color: t.color }))
        .id;
    teams.set(t.key, id);
  }
  console.log(`teams: ${teams.size}`);

  /* Teammates: user rows as sign-up makes them, then they join by invitation. */
  const people: string[] = [];
  for (const [name, role] of PEOPLE) {
    const handle = name.toLowerCase().replace(/[^a-z]+/g, ".");
    const email = `${handle}@demo.clyra.dev`;
    const [found] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email));
    let id = found?.id;
    if (!id) {
      id = newId();
      await db.insert(schema.user).values({
        id,
        name,
        email,
        username: handle.replace(/\./g, "_"),
        emailVerified: true,
        profileCompletedAt: new Date(),
      });
      await db.insert(schema.principal).values({ id, kind: "user" });
    }
    const [member] = await db
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(and(eq(schema.member.workspaceId, ws), eq(schema.member.principalId, id)));
    if (!member) {
      const res = await inviteMembers(ownerCtx, ws, { invites: [{ email, role }] });
      const token = res.tokens[0]?.token;
      if (token) await acceptInvitation(as(id), { token });
    }
    people.push(id);
  }
  console.log(`teammates: ${people.length}`);

  /* Team rosters */
  const rosters = new Map<TeamKey, string[]>();
  for (const t of TEAMS) {
    const teamId = teams.get(t.key) as string;
    const ids = [owner.id, ...ROSTER[t.key].map((i) => people[i] as string)];
    const current = new Set(
      (
        await db
          .select({ p: schema.teamMember.principalId })
          .from(schema.teamMember)
          .where(eq(schema.teamMember.teamId, teamId))
      ).map((r) => r.p),
    );
    for (const p of ids)
      if (!current.has(p)) await addTeamMember(ownerCtx, ws, teamId, { principalId: p });
    rosters.set(t.key, ids);
  }

  /* Workflow states per team */
  const states = new Map<TeamKey, { id: string; type: string; name: string }[]>();
  for (const [key, teamId] of teams) {
    states.set(
      key,
      await db
        .select({
          id: schema.workflowState.id,
          type: schema.workflowState.type,
          name: schema.workflowState.name,
        })
        .from(schema.workflowState)
        .where(eq(schema.workflowState.teamId, teamId))
        .orderBy(asc(schema.workflowState.position)),
    );
  }

  /* Cycles for Engineering, Mobile and Design */
  for (const key of ["ENG", "MOB", "DES"] as const) {
    const teamId = teams.get(key) as string;
    const [team] = await db
      .select({ on: schema.team.cyclesEnabled })
      .from(schema.team)
      .where(eq(schema.team.id, teamId));
    if (!team?.on)
      await updateCycleSettings(ownerCtx, ws, teamId, {
        enabled: true,
        durationWeeks: 2,
        upcomingCount: 3,
      });
  }
  const cycles = new Map<string, string[]>();
  for (const [key, teamId] of teams) {
    const rows = await db
      .select({ id: schema.cycle.id })
      .from(schema.cycle)
      .where(and(eq(schema.cycle.teamId, teamId), isNull(schema.cycle.completedAt)))
      .orderBy(asc(schema.cycle.startsOn));
    if (rows.length)
      cycles.set(
        key,
        rows.map((r) => r.id),
      );
  }

  /* Labels (workspace-wide), reused by name */
  const existingLabels = await db
    .select({ id: schema.label.id, name: schema.label.name })
    .from(schema.label)
    .where(and(eq(schema.label.workspaceId, ws), isNull(schema.label.teamId)));
  const labels = new Map(existingLabels.map((l) => [l.name, l.id]));
  for (const l of LABELS) {
    if (labels.has(l.name)) continue;
    const id = newId();
    await createLabel(ownerCtx, ws, {
      id,
      teamId: null,
      name: l.name,
      color: l.color,
      isGroup: l.group === "" ? true : undefined,
      parentId: l.group ? labels.get(l.group) : undefined,
    });
    labels.set(l.name, id);
  }
  const plainLabels = LABELS.filter((l) => l.group === undefined).map(
    (l) => labels.get(l.name) as string,
  );
  const areaLabels = ["Frontend", "Backend", "API", "Database"].map((n) => labels.get(n) as string);
  const platformLabels = ["iOS", "Android", "Web"].map((n) => labels.get(n) as string);
  console.log(`labels: ${labels.size}`);

  /* Projects with milestones */
  const projects: { id: string; teams: TeamKey[]; milestones: string[]; status: string }[] = [];
  const projectByName = new Map<string, string>();
  const fresh = new Set<string>();
  for (const [i, p] of PROJECTS.entries()) {
    const [found] = await db
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(and(eq(schema.project.workspaceId, ws), eq(schema.project.name, p.name)));
    if (found) {
      const ms = await db
        .select({ id: schema.projectMilestone.id })
        .from(schema.projectMilestone)
        .where(eq(schema.projectMilestone.projectId, found.id));
      projects.push({
        id: found.id,
        teams: p.teams,
        milestones: ms.map((m) => m.id),
        status: p.status,
      });
      projectByName.set(p.name, found.id);
      continue;
    }
    const id = newId();
    fresh.add(id);
    const milestones = p.milestones.map((name, m) => ({
      id: newId(),
      name,
      targetDate: { date: isoDay(-30 + i * 9 + m * 21), resolution: "day" as const },
    }));
    const teamIds = p.teams.map((k) => teams.get(k) as string);
    const pool = [...new Set(p.teams.flatMap((k) => rosters.get(k) ?? []))];
    const lead = pick(pool.filter((x) => x !== people[15]));
    await createProject(ownerCtx, ws, {
      id,
      name: p.name,
      summary: p.summary,
      icon: p.icon,
      color: p.color,
      status: p.status,
      priority: pick([1, 2, 2, 3, 3, 4] as const),
      leadId: lead,
      teamIds,
      memberIds: sample(pool, Math.min(pool.length, 5)),
      startDate: { date: isoDay(-60 + i * 5), resolution: "day" },
      targetDate: { date: isoDay(30 + i * 14), resolution: chance(0.3) ? "quarter" : "day" },
      description: doc(
        p.summary,
        "Goals: ship a first version, learn from early teams, then iterate.",
      ),
      milestones,
    });
    projects.push({
      id,
      teams: p.teams,
      milestones: milestones.map((m) => m.id),
      status: p.status,
    });
    projectByName.set(p.name, id);
  }
  console.log(`projects: ${projects.length}`);

  /* Issues */
  const created: { id: string; team: TeamKey }[] = [];
  const titleCount = new Map<string, number>();
  const titleFor = (key: TeamKey) => {
    const t = TITLES[key];
    const base = chance(0.35) ? pick(t.fixed) : `${pick(t.verbs)} ${pick(t.things)}`;
    const n = (titleCount.get(base) ?? 0) + 1;
    titleCount.set(base, n);
    // Real trackers repeat themes; a suffix keeps repeats from looking copy-pasted.
    return n === 1
      ? base
      : `${base} (${pick(["follow-up", "part 2", "edge cases", "v2", "regression", "web", "mobile"])})`;
  };
  const teamWeights: [TeamKey, number][] = [
    ["ENG", 34],
    ["DES", 12],
    ["PRD", 10],
    ["MOB", 16],
    ["INF", 14],
    ["GRO", 14],
  ];

  async function makeIssue(key: TeamKey, parentId: string | null = null, projectId?: string) {
    const teamId = teams.get(key) as string;
    const roster = rosters.get(key) as string[];
    const teamStates = states.get(key) ?? [];
    const type = weighted([
      ["backlog", 24],
      ["unstarted", 20],
      ["started", 18],
      ["completed", 32],
      ["canceled", 6],
    ]);
    const options = teamStates.filter((s) => s.type === type);
    const state = options.length ? pick(options) : teamStates[0];
    const assignee = chance(0.82) ? pick(roster) : null;
    // The owner files the issues they own, so seeding doesn't flood their inbox.
    const creator = assignee === owner.id ? owner.id : pick(roster);
    const labelIds = sample(
      plainLabels,
      weighted([
        [0, 3],
        [1, 5],
        [2, 2],
      ]),
    );
    if (chance(0.45)) labelIds.push(pick(areaLabels));
    if (key === "MOB" || chance(0.1)) labelIds.push(pick(platformLabels));
    const project =
      projectId !== undefined
        ? projects.find((p) => p.id === projectId)
        : chance(0.55)
          ? pick(
              projects
                .filter((p) => p.teams.includes(key))
                .concat([undefined as never])
                .filter(Boolean),
            )
          : undefined;
    const teamCycles = cycles.get(key);
    const done = type === "completed" || type === "canceled";
    const id = newId();
    await createIssue(as(creator), ws, {
      id,
      teamId,
      title: titleFor(key),
      description: chance(0.6)
        ? pick([
            "Steps to reproduce:\n\n1. Open the page\n2. Do the thing\n3. See the error",
            "Context from the last planning session. We agreed to keep the scope small.",
            "See the attached recording. Happens about once a day for a few customers.",
            "Acceptance criteria:\n\n- Works offline\n- Has tests\n- Documented",
          ])
        : null,
      stateId: state?.id ?? null,
      assigneeId: assignee,
      priority: weighted<Priority>([
        [0, 22],
        [1, 8],
        [2, 22],
        [3, 30],
        [4, 18],
      ]),
      estimate: chance(0.6) ? pick([1, 2, 3, 5, 8, 13] as const) : null,
      labelIds,
      parentId,
      dueDate: chance(0.3) ? isoDay(Math.round(-20 + rand() * 80)) : null,
      projectId: project?.id ?? null,
      milestoneId: project && chance(0.6) ? pick(project.milestones) : null,
      cycleId: teamCycles && !done && type !== "backlog" && chance(0.6) ? pick(teamCycles) : null,
    });
    created.push({ id, team: key });
    return id;
  }

  const started = Date.now();
  while (created.length < ISSUE_TARGET) {
    const key = weighted(teamWeights);
    const parent = await makeIssue(key);
    if (chance(0.14)) {
      const parentRow = await db
        .select({ projectId: schema.issue.projectId })
        .from(schema.issue)
        .where(eq(schema.issue.id, parent));
      const n = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i++)
        await makeIssue(key, parent, parentRow[0]?.projectId ?? undefined);
    }
    if (created.length % 100 < 1)
      console.log(`issues: ${created.length} (${Math.round((Date.now() - started) / 1000)}s)`);
  }
  console.log(`issues: ${created.length}`);

  /* Relations within a team */
  let relations = 0;
  const byTeam = new Map<TeamKey, string[]>();
  for (const c of created) byTeam.set(c.team, [...(byTeam.get(c.team) ?? []), c.id]);
  for (let i = 0; i < Math.round(ISSUE_TARGET / 10); i++) {
    const ids = byTeam.get(weighted(teamWeights)) ?? [];
    const [a, b] = sample(ids, 2);
    if (!a || !b) continue;
    try {
      await createIssueRelation(ownerCtx, ws, {
        id: newId(),
        issueId: a,
        relatedIssueId: b,
        type: weighted([
          ["blocks", 5],
          ["related", 4],
          ["duplicate", 1],
        ]),
      });
      relations++;
    } catch {
      // A pair already related, or a duplicate cycle: skip it.
    }
  }
  console.log(`relations: ${relations}`);

  /* Comments, written by the issue's team, rarely by the owner */
  const ownerIssues = new Set(
    (
      await db
        .select({ id: schema.issue.id })
        .from(schema.issue)
        .where(and(eq(schema.issue.workspaceId, ws), eq(schema.issue.creatorId, owner.id)))
    ).map((r) => r.id),
  );
  let comments = 0;
  for (const c of sample(created, Math.round(ISSUE_TARGET * 0.4))) {
    // Comments on the owner's own issues would notify them; keep only a few for a lively inbox.
    if (ownerIssues.has(c.id) && !chance(0.08)) continue;
    const roster = (rosters.get(c.team) ?? []).filter((p) => p !== owner.id && p !== people[15]);
    const n = weighted([
      [1, 5],
      [2, 3],
      [3, 2],
      [5, 1],
    ]);
    let parent: string | null = null;
    for (let i = 0; i < n; i++) {
      const id = newId();
      await createComment(as(pick(roster)), ws, {
        id,
        issueId: c.id,
        parentId: parent && chance(0.4) ? parent : null,
        body: doc(pick(COMMENTS)),
      });
      parent ??= id;
      comments++;
    }
  }
  console.log(`comments: ${comments}`);

  /* Project updates for active work */
  let updates = 0;
  for (const p of projects.filter(
    (x) => fresh.has(x.id) && (x.status === "started" || x.status === "paused"),
  )) {
    for (const health of sample(["on_track", "on_track", "at_risk", "off_track"] as const, 2)) {
      const [row] = await db
        .select({ leadId: schema.project.leadId })
        .from(schema.project)
        .where(eq(schema.project.id, p.id));
      await createProjectUpdate(as(row?.leadId ?? owner.id), ws, {
        id: newId(),
        projectId: p.id,
        health,
        body: doc(
          health === "on_track"
            ? "Good progress this week. The main flow works end to end and we're polishing edge cases."
            : health === "at_risk"
              ? "Scope grew after customer feedback. We may slip the next milestone by a week."
              : "Blocked on an upstream dependency. Escalated and looking at a workaround.",
        ),
      });
      updates++;
    }
  }
  console.log(`project updates: ${updates}`);

  /* Initiatives */
  const knownInitiatives = new Set(
    (
      await db
        .select({ name: schema.initiative.name })
        .from(schema.initiative)
        .where(eq(schema.initiative.workspaceId, ws))
    ).map((r) => r.name),
  );
  for (const init of INITIATIVES) {
    if (knownInitiatives.has(init.name)) continue;
    await createInitiative(ownerCtx, ws, {
      id: newId(),
      name: init.name,
      status: init.status,
      ownerId: pick([owner.id, people[0], people[2]] as string[]),
      targetDate: { date: isoDay(120), resolution: "quarter" },
      projectIds: init.projects.map((n) => projectByName.get(n)).filter((x): x is string => !!x),
    });
  }
  console.log(`initiatives: ${INITIATIVES.length}`);

  const total = await db
    .select({ id: schema.issue.id })
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.workspaceId, ws),
        isNull(schema.issue.deletedAt),
        inArray(schema.issue.teamId, [...teams.values()]),
      ),
    );
  console.log(`Done. ${total.length} issues across ${teams.size} teams.`);
}

try {
  await main();
} finally {
  await pool.end();
}
