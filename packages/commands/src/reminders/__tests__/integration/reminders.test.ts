import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cancelReminder,
  createDocument,
  createIssue,
  createTeam,
  createWorkspace,
  deleteDocument,
  fireDueReminders,
  reminderEventId,
  setReminder,
  updateNotificationPreferences,
  updateReminder,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("reminders", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let secret = "";
  const as = (principalId: string) => ({ db, principalId });
  const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  async function addMember(principalId: string, role: "member" | "guest") {
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId, role });
  }
  const issue = async (teamId: string) =>
    (
      await createIssue(as(owner), ws, {
        id: newId(),
        teamId,
        title: "Follow up",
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
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)))
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);
  const remindersOf = (userId: string) =>
    db.select().from(schema.reminder).where(eq(schema.reminder.userId, userId));
  const notificationsOf = (userId: string) =>
    db
      .select()
      .from(schema.notification)
      .where(and(eq(schema.notification.userId, userId), eq(schema.notification.type, "reminder")));
  /** Fire as if it were `minutes` from now, in this test's workspace only. */
  const fireAt = (minutes: number) =>
    fireDueReminders(db, { now: new Date(Date.now() + minutes * 60_000), workspaceId: ws });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Remind", urlKey: `rem-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(guest, "guest");
  });
  afterAll(() => pool.end());

  it("sets one reminder per thing, syncing only to its owner", async () => {
    const issueId = await issue(eng);
    const before = await head();
    const r = await setReminder(as(member), ws, {
      id: newId(),
      target: { kind: "issue", issueId },
      remindAt: inMinutes(60),
    });
    expect(r.issueId).toBe(issueId);
    // Setting it again moves the same reminder.
    const moved = await setReminder(as(member), ws, {
      id: newId(),
      target: { kind: "issue", issueId },
      remindAt: inMinutes(120),
    });
    expect(moved.id).toBe(r.id);
    expect(Date.parse(moved.remindAt)).toBeGreaterThan(Date.parse(r.remindAt));
    expect(await actionsSince(before)).toEqual([
      `reminder:I:user:${member}`,
      `reminder:U:user:${member}`,
    ]);
    await cancelReminder(as(member), ws, r.id);
  });

  it("only reminds about things the person can see", async () => {
    const hidden = await issue(secret);
    await expect(
      setReminder(as(member), ws, {
        id: newId(),
        target: { kind: "issue", issueId: hidden },
        remindAt: inMinutes(60),
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    const doc = await createDocument(as(owner), ws, { id: newId(), title: "Owner's notes" });
    await expect(
      setReminder(as(guest), ws, {
        id: newId(),
        target: { kind: "document", documentId: doc.id },
        remindAt: inMinutes(60),
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses times in the past or more than five years ahead", async () => {
    const issueId = await issue(eng);
    const target = { kind: "issue" as const, issueId };
    await expect(
      setReminder(as(member), ws, { id: newId(), target, remindAt: inMinutes(-10) }),
    ).rejects.toMatchObject({ code: "validation", field: "remindAt" });
    await expect(
      setReminder(as(member), ws, { id: newId(), target, remindAt: inMinutes(60 * 24 * 365 * 6) }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("is changed and cancelled only by its owner", async () => {
    const doc = await createDocument(as(member), ws, { id: newId(), title: "Plan" });
    const r = await setReminder(as(member), ws, {
      id: newId(),
      target: { kind: "document", documentId: doc.id },
      remindAt: inMinutes(30),
    });
    await expect(
      updateReminder(as(owner), ws, r.id, { remindAt: inMinutes(90) }),
    ).rejects.toMatchObject({ code: "not_found" });
    // Someone else's cancel finds nothing to delete.
    await cancelReminder(as(owner), ws, r.id);
    expect(await remindersOf(member)).toHaveLength(1);
    const moved = await updateReminder(as(member), ws, r.id, { remindAt: inMinutes(90) });
    expect(Date.parse(moved.remindAt)).toBeGreaterThan(Date.now() + 80 * 60_000);
    const before = await head();
    await cancelReminder(as(member), ws, r.id);
    // Cancelling twice is fine.
    await cancelReminder(as(member), ws, r.id);
    expect(await remindersOf(member)).toHaveLength(0);
    expect(await actionsSince(before)).toEqual([`reminder:D:user:${member}`]);
  });

  it("fires due reminders into the inbox once, and deletes them", async () => {
    const doc = await createDocument(as(member), ws, { id: newId(), title: "Launch" });
    const r = await setReminder(as(member), ws, {
      id: newId(),
      target: { kind: "document", documentId: doc.id },
      remindAt: inMinutes(10),
    });
    expect(await fireAt(5)).toBe(0); // not due yet
    const before = await head();
    expect(await fireAt(11)).toBe(1);
    expect(await remindersOf(member)).toHaveLength(0);
    const [n] = await notificationsOf(member);
    expect(n).toMatchObject({ documentId: doc.id, actorId: null, readAt: null });
    expect(n?.sourceEventId).toBe(reminderEventId({ id: r.id, remindAt: new Date(r.remindAt) }));
    expect(await actionsSince(before)).toEqual([
      `notification:I:user:${member}`,
      `reminder:D:user:${member}`,
    ]);
    // A retry, or a second worker, writes nothing more.
    expect(await fireAt(12)).toBe(0);
    expect(await notificationsOf(member)).toHaveLength(1);
  });

  it("fires again after being rescheduled, under a new event id", async () => {
    const r = { id: newId(), remindAt: new Date("2027-01-01T09:00:00Z") };
    const again = { ...r, remindAt: new Date("2027-01-02T09:00:00Z") };
    expect(reminderEventId(r)).toBe(reminderEventId({ ...r }));
    expect(reminderEventId(r)).not.toBe(reminderEventId(again));
    expect(reminderEventId(r)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("drops reminders about things that went away, or that the person turned off", async () => {
    const doc = await createDocument(as(member), ws, { id: newId(), title: "Scratch" });
    await setReminder(as(member), ws, {
      id: newId(),
      target: { kind: "document", documentId: doc.id },
      remindAt: inMinutes(10),
    });
    await deleteDocument(as(member), ws, doc.id);
    const issueId = await issue(eng);
    await setReminder(as(owner), ws, {
      id: newId(),
      target: { kind: "issue", issueId },
      remindAt: inMinutes(10),
    });
    await updateNotificationPreferences(as(owner), { inbox: { reminders: false } });
    const notifiedBefore = (await notificationsOf(member)).length;
    expect(await fireAt(11)).toBe(0);
    expect(await notificationsOf(member)).toHaveLength(notifiedBefore);
    expect(await notificationsOf(owner)).toHaveLength(0);
    // Both reminders are gone all the same.
    expect(await remindersOf(member)).toHaveLength(0);
    expect(await remindersOf(owner)).toHaveLength(0);
    await updateNotificationPreferences(as(owner), { inbox: { reminders: true } });
  });
});
