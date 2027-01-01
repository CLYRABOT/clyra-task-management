/**
 * The Node half of the Rust bootstrap parity check (plan 09 R2.1):
 * `server/crates/clyra-sync/tests/bootstrap_parity.rs` runs this against a fresh, migrated
 * database. It builds a varied workspace through the real commands, then prints what the Node
 * bootstrap and batch send each person, as one JSON object on stdout.
 *
 *   DATABASE_URL=postgres://… node packages/sync/scripts/bootstrap-fixture.ts
 */
import {
  addTeamMember,
  createComment,
  createCommentReaction,
  createDocument,
  createFavorite,
  createFavoriteFolder,
  createInitiative,
  createInitiativeUpdate,
  createIssueRelation,
  createLabel,
  createMilestone,
  createNotifications,
  createProject,
  createProjectLabel,
  createProjectUpdate,
  createReaction,
  createTeam,
  createView,
  loadActor,
  pinDocument,
  setReminder,
} from "@clyra/commands";
import { createDb, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { aWorld } from "../../commands/src/testing/index.ts";
import { batch, bootstrap } from "../src/bootstrap/index.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const { db, pool } = createDb(url);

const doc = (t: string) =>
  ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
  }) as never;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

const world = await aWorld(db, "Parity");
const ws = world.workspaceId;
const { owner } = world;
const member = await world.aPerson("Mia Member", "member");
const guest = await world.aPerson("Gus Guest", "guest");

const eng = await world.aTeam("Engineering", "ENG");
const secret = await createTeam(owner.as, ws, { name: "Secret", key: "SEC", private: true });
if (!eng || !secret) throw new Error("teams were not created");
await addTeamMember(owner.as, ws, eng.id, { principalId: guest.id });

const label = await createLabel(owner.as, ws, {
  id: newId(),
  teamId: eng.id,
  name: "Bug",
  color: "#e5484d",
});
await createLabel(owner.as, ws, {
  id: newId(),
  teamId: null,
  name: "Everywhere",
  color: "#000000",
});
const open = await world.anIssue(eng.id, { title: "Open", labelIds: [label.id], priority: 2 });
const other = await world.anIssue(eng.id, { title: "Other", assigneeId: member.id });
const recent = await world.anIssue(eng.id, { title: "Closed lately" });
const old = await world.anIssue(eng.id, { title: "Closed long ago" });
const oldButNotified = await world.anIssue(eng.id, { title: "Closed long ago, in my inbox" });
await world.anIssue(secret.id, { title: "Private work" });
const closedAt = (id: string, at: Date) =>
  db.update(schema.issue).set({ completedAt: at }).where(eq(schema.issue.id, id));
await closedAt(recent.id, daysAgo(2));
await closedAt(old.id, daysAgo(40));
await closedAt(oldButNotified.id, daysAgo(45));

const comment = await createComment(owner.as, ws, {
  id: newId(),
  issueId: open.id,
  body: doc("First"),
});
await createReaction(member.as, ws, { id: newId(), issueId: open.id, emoji: "👍" });
await createCommentReaction(member.as, ws, { id: newId(), commentId: comment.id, emoji: "🎉" });
await createIssueRelation(owner.as, ws, {
  id: newId(),
  issueId: open.id,
  relatedIssueId: other.id,
  type: "related",
});

const projectLabel = await createProjectLabel(owner.as, ws, {
  id: newId(),
  name: "Q1",
  color: "#00aa00",
});
const project = await createProject(owner.as, ws, {
  id: newId(),
  name: "Launch",
  teamIds: [eng.id, secret.id],
  memberIds: [member.id, owner.id],
  labelIds: [projectLabel.id],
});
await createMilestone(owner.as, ws, { id: newId(), projectId: project.id, name: "Beta" });
await createProjectUpdate(owner.as, ws, {
  id: newId(),
  projectId: project.id,
  health: "on_track",
  body: doc("Going well"),
});
await createProject(owner.as, ws, { id: newId(), name: "Secret plan", teamIds: [secret.id] });

const initiative = await createInitiative(owner.as, ws, { id: newId(), name: "Grow" });
await createInitiativeUpdate(owner.as, ws, {
  id: newId(),
  initiativeId: initiative.id,
  health: "at_risk",
  body: doc("Slow"),
});

const wsDoc = await createDocument(owner.as, ws, {
  id: newId(),
  title: "Handbook",
  place: { container: "workspace" },
});
await createDocument(owner.as, ws, {
  id: newId(),
  title: "Team notes",
  place: { container: "team", teamId: eng.id },
});
await createDocument(owner.as, ws, {
  id: newId(),
  title: "Secret notes",
  place: { container: "team", teamId: secret.id },
});
await createDocument(member.as, ws, { id: newId(), title: "Mine" });
if (!wsDoc) throw new Error("document was not created");
await pinDocument(member.as, ws, wsDoc.id, { id: newId() });

const folder = await createFavoriteFolder(member.as, ws, { id: newId(), name: "Daily" });
await createFavorite(member.as, ws, {
  id: newId(),
  target: { kind: "issue", issueId: open.id },
  folderId: folder.id,
});
await setReminder(member.as, ws, {
  id: newId(),
  target: { kind: "issue", issueId: other.id },
  remindAt: new Date(Date.now() + 3_600_000).toISOString(),
});
const filter = { kind: "group", combinator: "and", children: [] } as never;
for (const [by, scope, teamId] of [
  [member, "personal", null],
  [owner, "workspace", null],
  [owner, "team", eng.id],
] as const)
  await createView(by.as, ws, {
    id: newId(),
    kind: "issue",
    name: `${scope} view`,
    filter,
    scope,
    teamId,
  });
// Two events: one event gives each person at most one notification.
for (const [type, issueId] of [
  ["issue_assigned", other.id],
  ["issue_comment", oldButNotified.id],
] as const)
  await createNotifications(db, {
    workspaceId: ws,
    sourceEventId: newId(),
    actorId: owner.id,
    candidates: [{ userId: member.id, type, issueId }],
  });

const cases = [
  { name: "owner", who: owner.id },
  { name: "member", who: member.id },
  { name: "guest", who: guest.id },
  { name: "owner, one team", who: owner.id, teams: [eng.id] },
  { name: "member, a team they can't see", who: member.id, teams: [secret.id] },
];
const out = {
  workspaceId: ws,
  cases: [] as object[],
  batches: [] as object[],
};
for (const c of cases)
  out.cases.push({
    ...c,
    lines: await bootstrap(db, ws, c.who, c.teams ? { teams: c.teams } : {}),
  });
const queries = [
  { model: "issue_history", issueId: open.id },
  { model: "project_history", projectId: project.id },
  { model: "closed_issues", teamId: eng.id },
  { model: "closed_issues", teamId: secret.id },
] as const;
for (const who of [owner, member, guest])
  for (const q of queries) {
    const actor = await loadActor(db, ws, who.id);
    out.batches.push({ who: who.id, query: q, lines: await batch(db, actor, q) });
  }
process.stdout.write(JSON.stringify(out));
await pool.end();
