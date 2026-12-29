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
import { fanOut } from "../../notify.ts";

const url = process.env.DATABASE_URL ?? "";

// Against Postgres, through the real commands and their outbox events. A dev server's worker on
// the same database may fan the same events out too: the assertions read the resulting rows,
// which are the same however many times an event is handled.
describe.skipIf(!url)("notification fan-out", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let other = "";
  let ws = "";
  let eng = "";
  let secret = "";
  let seen = "00000000-0000-0000-0000-000000000000";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: id, role: "member" });
    return id;
  }
  /** Fan out every event since the last call, twice over (a retried job). */
  async function flush() {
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
  const inbox = async (userId: string) =>
    (
      await db
        .select()
        .from(schema.notification)
        .where(and(eq(schema.notification.userId, userId), eq(schema.notification.workspaceId, ws)))
        .orderBy(asc(schema.notification.createdAt), asc(schema.notification.id))
    ).map((n) => n.type);
  const issue = async (teamId: string, assigneeId: string | null = null) =>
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
  const mention = (id: string) => ({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "mention", attrs: { id, label: "someone" } }] },
    ],
  });

  beforeAll(async () => {
    await runMigrations(url);
    owner = newId();
    await db
      .insert(schema.user)
      .values({ id: owner, name: "owner", username: owner, email: `owner.${tag}@example.com` });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    ws =
      (await createWorkspace(as(owner), { name: "Notify", urlKey: `ntf-${tag}`, logoUrl: null }))
        ?.id ?? "";
    member = await makeUser("member");
    other = await makeUser("other");
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await flush();
  });
  afterAll(() => pool.end());

  it("assigns, comments, mentions and closes, once per person, never to the actor", async () => {
    await createTeamNotificationSetting(as(other), ws, {
      id: newId(),
      teamId: eng,
      issueDone: true,
    });
    const id = await issue(eng, member);
    await flush();
    expect(await inbox(member)).toEqual(["issue_assigned"]);
    expect(await inbox(owner)).toEqual([]);

    // A comment: the creator (subscribed) hears of it, the mentioned person is mentioned, the
    // author hears nothing.
    await createComment(as(member), ws, {
      id: newId(),
      issueId: id,
      body: mention(other) as never,
    });
    await flush();
    expect(await inbox(owner)).toEqual(["issue_comment"]);
    expect(await inbox(other)).toEqual(["issue_mentioned"]);
    expect(await inbox(member)).toEqual(["issue_assigned"]);

    // Closing it: subscribers get the status change, the done-watcher their team notification.
    const [done] = await db
      .select()
      .from(schema.workflowState)
      .where(and(eq(schema.workflowState.teamId, eng), eq(schema.workflowState.type, "completed")));
    await updateIssue(as(owner), ws, id, { stateId: done?.id });
    await flush();
    expect(await inbox(member)).toEqual(["issue_assigned", "issue_status"]);
    expect(await inbox(other)).toEqual(["issue_mentioned", "team_issue_done"]);
    const [status] = await db
      .select()
      .from(schema.notification)
      .where(
        and(eq(schema.notification.userId, member), eq(schema.notification.type, "issue_status")),
      );
    expect(status).toMatchObject({ actorId: owner, issueId: id });
    expect((status?.data as { toStateId?: string } | undefined)?.toStateId).toBe(done?.id);
  });

  it("skips people who can't see the issue and categories they turned off", async () => {
    const id = await issue(eng);
    await createComment(as(member), ws, {
      id: newId(),
      issueId: id,
      body: text("following") as never,
    });
    await flush();
    const before = (await inbox(member)).length;

    // The issue moves to a private team the commenter isn't on: no more notifications for them.
    await updateIssue(as(owner), ws, id, { teamId: secret });
    await createComment(as(owner), ws, {
      id: newId(),
      issueId: id,
      body: text("secret now") as never,
    });
    await flush();
    expect(await inbox(member)).toHaveLength(before);

    await updateNotificationPreferences(as(other), { inbox: { comments: false, mentions: false } });
    const open = await issue(eng);
    await createComment(as(other), ws, { id: newId(), issueId: open, body: text("mine") as never });
    await createComment(as(member), ws, {
      id: newId(),
      issueId: open,
      body: mention(other) as never,
    });
    await flush();
    const types = await inbox(other);
    expect(types.filter((t) => t === "issue_comment" || t === "issue_mentioned")).toHaveLength(1);
  });
});
