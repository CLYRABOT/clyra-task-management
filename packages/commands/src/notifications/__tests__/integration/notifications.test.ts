import { createDb, runMigrations, schema } from "@clyra/db";
import { DEFAULT_NOTIFICATION_PREFERENCES, newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bulkNotifications,
  createIssue,
  createNotifications,
  createTeam,
  createWorkspace,
  deleteNotification,
  getNotificationPreferences,
  pruneNotifications,
  updateNotification,
  updateNotificationPreferences,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("notifications", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let ws = "";
  let issueId = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const notify = (userId: string, createdAt?: Date) =>
    createNotifications(db, {
      workspaceId: ws,
      sourceEventId: newId(),
      actorId: null,
      candidates: [{ userId, type: "issue_comment", issueId }],
      ...(createdAt && { createdAt }),
    });
  const mine = (userId = member) =>
    db
      .select()
      .from(schema.notification)
      .where(and(eq(schema.notification.userId, userId), eq(schema.notification.workspaceId, ws)))
      .orderBy(asc(schema.notification.createdAt));
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(
          and(
            eq(schema.syncAction.workspaceId, ws),
            gt(schema.syncAction.syncId, since),
            eq(schema.syncAction.model, "notification"),
          ),
        )
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.action}:${[...a.syncGroups].join(",")}`);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    ws =
      (await createWorkspace(as(owner), { name: "Inbox", urlKey: `inb-${tag}`, logoUrl: null }))
        ?.id ?? "";
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: member, role: "member" });
    const eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    issueId = (
      await createIssue(as(owner), ws, {
        id: newId(),
        teamId: eng,
        title: "Inbox",
        description: null,
        stateId: null,
        assigneeId: null,
        priority: 0,
        estimate: null,
        labelIds: [],
        parentId: null,
        dueDate: null,
      })
    ).id;
  });
  afterAll(() => pool.end());

  it("writes one per event and person, syncing only to the recipient", async () => {
    const before = await head();
    const sourceEventId = newId();
    const write = () =>
      createNotifications(db, {
        workspaceId: ws,
        sourceEventId,
        actorId: owner,
        candidates: [
          { userId: member, type: "issue_comment", issueId },
          { userId: member, type: "issue_mentioned", issueId },
          { userId: owner, type: "issue_comment", issueId },
        ],
      });
    expect(await write()).toBe(1);
    expect(await write()).toBe(0);
    const rows = await mine();
    expect(rows.map((n) => n.type)).toEqual(["issue_mentioned"]);
    expect(await actionsSince(before)).toEqual([`I:user:${member}`]);
  });

  it("writes even when a referenced comment is already gone", async () => {
    const sourceEventId = newId();
    expect(
      await createNotifications(db, {
        workspaceId: ws,
        sourceEventId,
        actorId: newId(), // a principal that doesn't exist (any more)
        candidates: [{ userId: owner, type: "issue_comment", issueId, commentId: newId() }],
      }),
    ).toBe(1);
    const [row] = await db
      .select()
      .from(schema.notification)
      .where(eq(schema.notification.sourceEventId, sourceEventId));
    expect(row).toMatchObject({ commentId: null, actorId: null, issueId });
    await db
      .delete(schema.notification)
      .where(eq(schema.notification.sourceEventId, sourceEventId));
  });

  it("marks read, snoozes and deletes only your own", async () => {
    const [n] = await mine();
    if (!n) throw new Error("no notification");
    const readAt = new Date().toISOString();
    const read = await updateNotification(as(member), ws, n.id, { readAt });
    expect(read.readAt).not.toBeNull();
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const snoozed = await updateNotification(as(member), ws, n.id, {
      readAt: null,
      snoozedUntil: until,
    });
    expect(snoozed).toMatchObject({ readAt: null });
    expect(Date.parse(snoozed.snoozedUntil ?? "")).toBe(Date.parse(until));
    await expect(updateNotification(as(owner), ws, n.id, { readAt })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(deleteNotification(as(owner), ws, n.id)).rejects.toMatchObject({
      code: "not_found",
    });
    const before = await head();
    await deleteNotification(as(member), ws, n.id);
    expect(await mine()).toEqual([]);
    expect(await actionsSince(before)).toEqual([`D:user:${member}`]);
  });

  it("marks everything showing read, then deletes what's read", async () => {
    await notify(member);
    await notify(member);
    await notify(member);
    const [snoozed] = await mine();
    if (!snoozed) throw new Error("no notification");
    await updateNotification(as(member), ws, snoozed.id, {
      snoozedUntil: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(await bulkNotifications(as(member), ws, { action: "readAll" })).toEqual({ count: 2 });
    expect((await mine()).filter((n) => n.readAt).length).toBe(2);
    expect(await bulkNotifications(as(member), ws, { action: "deleteRead" })).toEqual({ count: 2 });
    expect((await mine()).map((n) => n.id)).toEqual([snoozed.id]);
    expect(await bulkNotifications(as(member), ws, { action: "deleteAll" })).toEqual({ count: 1 });
    expect(await mine()).toEqual([]);
  });

  it("prunes old and excess notifications with delete actions", async () => {
    const old = new Date(Date.now() - 100 * 86_400_000);
    await notify(owner, old);
    await notify(owner);
    await notify(owner);
    await notify(owner);
    const before = await head();
    // Keep at most 2 per person: the old one goes for its age, one more for the cap.
    await pruneNotifications(db, { maxPerUser: 2, workspaceId: ws });
    expect(await mine(owner)).toHaveLength(2);
    expect((await actionsSince(before)).filter((a) => a === `D:user:${owner}`)).toHaveLength(2);
  });

  it("stores notification preferences with defaults and partial changes", async () => {
    expect(await getNotificationPreferences(db, member)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    const next = await updateNotificationPreferences(as(member), {
      inbox: { comments: false },
      emailMode: "immediate",
    });
    expect(next.inbox).toEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES.inbox, comments: false });
    expect(next.emailMode).toBe("immediate");
    expect(await getNotificationPreferences(db, member)).toEqual(next);
    await expect(
      updateNotificationPreferences(as(member), { emailMode: "hourly" as never }),
    ).rejects.toMatchObject({ code: "validation" });
  });
});
