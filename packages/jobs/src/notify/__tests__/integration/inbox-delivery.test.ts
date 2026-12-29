import {
  createComment,
  createIssue,
  createTeam,
  createTeamNotificationSetting,
  createWorkspace,
  type OutboxEvent,
  updateIssue,
  updateNotificationPreferences,
} from "@clyra/commands";
import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fanOut } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";

// Against Postgres, through the real commands and their outbox events. A dev server's worker on
// the same database may fan the same events out too: the assertions read the resulting rows,
// which are the same however many times an event is handled.
describe.skipIf(!url)("Notifications: delivery to the inbox", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const as = (principalId: string) => ({ db, principalId });
  let owner = "";
  let ws = "";
  let eng = "";
  let secret = "";
  let seen = "00000000-0000-0000-0000-000000000000";

  async function aUser(name: string) {
    const id = newId();
    const email = `${name.toLowerCase()}.${tag}.${id.slice(-6)}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  /** A workspace member. */
  async function aMember(name: string) {
    const id = await aUser(name);
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: id, role: "member" });
    return id;
  }
  /** An issue the owner created. */
  const anIssue = async (teamId: string, assigneeId: string | null = null) =>
    (
      await createIssue(as(owner), ws, {
        id: newId(),
        teamId,
        title: "Notify",
        description: null,
        stateId: null,
        assigneeId,
        priority: 0,
        estimate: null,
        labelIds: [],
        parentId: null,
        dueDate: null,
      })
    ).id;
  const text = (t: string) => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
  });
  const mentionOf = (id: string) => ({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "mention", attrs: { id, label: "someone" } }] },
    ],
  });
  const comment = (by: string, issueId: string, body: object) =>
    createComment(as(by), ws, { id: newId(), issueId, body: body as never });

  /** Fans out every event since the last call, each twice over (as a retried job would). */
  async function deliver() {
    const rows = await db
      .select()
      .from(schema.outbox)
      .where(and(eq(schema.outbox.workspaceId, ws), gt(schema.outbox.id, seen)))
      .orderBy(asc(schema.outbox.id));
    for (const r of rows) {
      const event = {
        id: r.id,
        workspaceId: r.workspaceId,
        actorId: r.actorId,
        topic: r.topic,
        payload: r.payload,
        createdAt: r.createdAt.toISOString(),
      } as OutboxEvent;
      await fanOut(db, event);
      await fanOut(db, event);
      seen = r.id;
    }
  }
  /** The types in someone's inbox, oldest first; only about `issueId` when given. */
  const inbox = async (userId: string, issueId?: string) =>
    (
      await db
        .select()
        .from(schema.notification)
        .where(
          and(
            eq(schema.notification.userId, userId),
            eq(schema.notification.workspaceId, ws),
            issueId ? eq(schema.notification.issueId, issueId) : undefined,
          ),
        )
        .orderBy(asc(schema.notification.createdAt), asc(schema.notification.id))
    ).map((n) => n.type);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await aUser("Owner");
    ws =
      (await createWorkspace(as(owner), { name: "Notify", urlKey: `ntf-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await deliver();
  });
  afterAll(() => pool.end());

  describe("assignments", () => {
    it("tells the assignee of a new issue, once even when the job is retried", async () => {
      const assignee = await aMember("Assignee");
      await anIssue(eng, assignee);
      await deliver();
      expect(await inbox(assignee)).toEqual(["issue_assigned"]);
    });

    it("tells the person who made the change nothing", async () => {
      const assignee = await aMember("Assignee");
      const issue = await anIssue(eng, assignee);
      await deliver();
      expect(await inbox(owner, issue)).toEqual([]);
    });
  });

  describe("comments", () => {
    it("tells the issue's creator, who is subscribed, about a comment", async () => {
      const commenter = await aMember("Commenter");
      const issue = await anIssue(eng);
      await comment(commenter, issue, text("looks good"));
      await deliver();
      expect(await inbox(owner, issue)).toEqual(["issue_comment"]);
    });

    it("tells someone mentioned in a comment that they were mentioned", async () => {
      const commenter = await aMember("Commenter");
      const mentioned = await aMember("Mentioned");
      const issue = await anIssue(eng);
      await comment(commenter, issue, mentionOf(mentioned));
      await deliver();
      expect(await inbox(mentioned)).toEqual(["issue_mentioned"]);
    });

    it("tells a comment's author nothing about their own comment", async () => {
      // Given the assignee, who is subscribed, comments
      const assignee = await aMember("Assignee");
      const issue = await anIssue(eng, assignee);
      await comment(assignee, issue, mentionOf(await aMember("Mentioned")));
      await deliver();
      // Then they have only their assignment
      expect(await inbox(assignee)).toEqual(["issue_assigned"]);
    });
  });

  describe("closing an issue", () => {
    const close = async (issueId: string) => {
      const [done] = await db
        .select()
        .from(schema.workflowState)
        .where(
          and(eq(schema.workflowState.teamId, eng), eq(schema.workflowState.type, "completed")),
        );
      await updateIssue(as(owner), ws, issueId, { stateId: done?.id });
      return done?.id;
    };

    it("tells subscribers the status changed, by whom and to what", async () => {
      const assignee = await aMember("Assignee");
      const issue = await anIssue(eng, assignee);
      const doneId = await close(issue);
      await deliver();
      expect(await inbox(assignee)).toEqual(["issue_assigned", "issue_status"]);
      const [status] = await db
        .select()
        .from(schema.notification)
        .where(
          and(
            eq(schema.notification.userId, assignee),
            eq(schema.notification.type, "issue_status"),
          ),
        );
      expect(status).toMatchObject({ actorId: owner, issueId: issue });
      expect((status?.data as { toStateId?: string } | undefined)?.toStateId).toBe(doneId);
    });

    it("tells someone watching the team for done issues", async () => {
      const watcher = await aMember("Watcher");
      await createTeamNotificationSetting(as(watcher), ws, {
        id: newId(),
        teamId: eng,
        issueDone: true,
      });
      const issue = await anIssue(eng);
      await close(issue);
      await deliver();
      expect(await inbox(watcher, issue)).toEqual(["team_issue_done"]);
    });
  });

  describe("what holds notifications back", () => {
    it("stops telling a commenter once the issue moves to a private team they're not on", async () => {
      // Given a member following an issue by commenting on it
      const follower = await aMember("Follower");
      const issue = await anIssue(eng);
      await comment(follower, issue, text("following"));
      await deliver();
      const before = await inbox(follower, issue);
      // When it moves to the private team and gets another comment
      await updateIssue(as(owner), ws, issue, { teamId: secret });
      await comment(owner, issue, text("secret now"));
      await deliver();
      // Then the follower hears nothing more
      expect(await inbox(follower, issue)).toEqual(before);
    });

    it("sends nothing from categories the person turned off", async () => {
      // Given someone who turned off comments and mentions, and follows an issue
      const quiet = await aMember("Quiet");
      await updateNotificationPreferences(as(quiet), {
        inbox: { comments: false, mentions: false },
      });
      const issue = await anIssue(eng);
      await comment(quiet, issue, text("mine"));
      // When someone else comments on it, mentioning them
      await comment(await aMember("Commenter"), issue, mentionOf(quiet));
      await deliver();
      expect(await inbox(quiet)).toEqual([]);
    });
  });
});
