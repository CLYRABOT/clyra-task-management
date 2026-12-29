import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelReminder,
  createDocument,
  deleteDocument,
  fireDueReminders,
  reminderEventId,
  setReminder,
  updateNotificationPreferences,
  updateReminder,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Reminders", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let guest: Person;
  let teamId = "";
  let privateTeamId = "";

  const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
  const remindersOf = (person: Person) =>
    db.select().from(schema.reminder).where(eq(schema.reminder.userId, person.id));
  const reminderNotificationsOf = (person: Person) =>
    db
      .select()
      .from(schema.notification)
      .where(
        and(eq(schema.notification.userId, person.id), eq(schema.notification.type, "reminder")),
      );
  const syncedSince = async (before: number) =>
    (await world.syncedSince(before)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );
  const anIssueIn = async (inTeam = teamId) => (await world.anIssue(inTeam)).id;
  const aDocument = async (by: Person, title = "Plan") =>
    createDocument(by.as, world.workspaceId, { id: newId(), title });
  const remindAboutIssue = (by: Person, issueId: string, minutes: number) =>
    setReminder(by.as, world.workspaceId, {
      id: newId(),
      target: { kind: "issue", issueId },
      remindAt: inMinutes(minutes),
    });
  const remindAboutDocument = (by: Person, documentId: string, minutes: number) =>
    setReminder(by.as, world.workspaceId, {
      id: newId(),
      target: { kind: "document", documentId },
      remindAt: inMinutes(minutes),
    });

  /** A workspace with a member, a guest, an open team and a private one. */
  async function aRemindersWorld() {
    world = await aWorld(db, "Remind");
    member = await world.aPerson("Member", "member");
    guest = await world.aPerson("Guest", "guest");
    teamId = (await world.aTeam()).id;
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  }

  beforeAll(async () => {
    await runMigrations(url);
    await aRemindersWorld();
  });
  afterAll(() => pool.end());

  describe("setting a reminder", () => {
    it("reminds the person about an issue", async () => {
      const issueId = await anIssueIn();
      const r = await remindAboutIssue(member, issueId, 60);
      expect(r.issueId).toBe(issueId);
    });

    it("keeps one reminder per thing: setting it again moves it", async () => {
      const issueId = await anIssueIn();
      const first = await remindAboutIssue(member, issueId, 60);
      const moved = await remindAboutIssue(member, issueId, 120);
      expect(moved.id).toBe(first.id);
      expect(Date.parse(moved.remindAt)).toBeGreaterThan(Date.parse(first.remindAt));
    });

    it("syncs the reminder only to its owner", async () => {
      const issueId = await anIssueIn();
      const before = await world.syncHead();
      await remindAboutIssue(member, issueId, 60);
      await remindAboutIssue(member, issueId, 120);
      expect(await syncedSince(before)).toEqual([
        `reminder:I:user:${member.id}`,
        `reminder:U:user:${member.id}`,
      ]);
    });

    it("refuses an issue in a private team the person isn't in", async () => {
      const hidden = await anIssueIn(privateTeamId);
      expect(await outcome(remindAboutIssue(member, hidden, 60))).toBe("not_found");
    });

    it("refuses a guest a document they can't see", async () => {
      const doc = await aDocument(world.owner, "Owner's notes");
      expect(await outcome(remindAboutDocument(guest, doc.id, 60))).toBe("not_found");
    });

    it("refuses a time in the past", async () => {
      const issueId = await anIssueIn();
      await expect(remindAboutIssue(member, issueId, -10)).rejects.toMatchObject({
        code: "validation",
        field: "remindAt",
      });
    });

    it("refuses a time more than five years ahead", async () => {
      const issueId = await anIssueIn();
      const sixYears = 60 * 24 * 365 * 6;
      expect(await outcome(remindAboutIssue(member, issueId, sixYears))).toBe("validation");
    });
  });

  describe("changing and cancelling a reminder", () => {
    it("lets the owner move it", async () => {
      const doc = await aDocument(member);
      const r = await remindAboutDocument(member, doc.id, 30);
      const moved = await updateReminder(member.as, world.workspaceId, r.id, {
        remindAt: inMinutes(90),
      });
      expect(Date.parse(moved.remindAt)).toBeGreaterThan(Date.now() + 80 * 60_000);
    });

    it("treats someone else's reminder as missing when they try to move it", async () => {
      const doc = await aDocument(member);
      const r = await remindAboutDocument(member, doc.id, 30);
      expect(
        await outcome(
          updateReminder(world.owner.as, world.workspaceId, r.id, { remindAt: inMinutes(90) }),
        ),
      ).toBe("not_found");
    });

    it("leaves the reminder in place when someone else cancels it", async () => {
      const doc = await aDocument(member);
      const r = await remindAboutDocument(member, doc.id, 30);
      await cancelReminder(world.owner.as, world.workspaceId, r.id);
      expect((await remindersOf(member)).map((x) => x.id)).toContain(r.id);
    });

    it("deletes it for the owner and syncs the delete only to them", async () => {
      const doc = await aDocument(member);
      const r = await remindAboutDocument(member, doc.id, 30);
      const before = await world.syncHead();
      await cancelReminder(member.as, world.workspaceId, r.id);
      expect((await remindersOf(member)).map((x) => x.id)).not.toContain(r.id);
      expect(await syncedSince(before)).toEqual([`reminder:D:user:${member.id}`]);
    });

    it("accepts cancelling twice", async () => {
      const doc = await aDocument(member);
      const r = await remindAboutDocument(member, doc.id, 30);
      await cancelReminder(member.as, world.workspaceId, r.id);
      expect(await outcome(cancelReminder(member.as, world.workspaceId, r.id))).toBe("ok");
    });
  });

  describe("firing due reminders", () => {
    /** Fire as if it were `minutes` from now, in this world's workspace only. */
    const fireAt = (minutes: number) =>
      fireDueReminders(db, {
        now: new Date(Date.now() + minutes * 60_000),
        workspaceId: world.workspaceId,
      });

    // Firing touches every due reminder of the workspace, so each case starts from an empty one.
    beforeEach(aRemindersWorld);

    it("doesn't fire a reminder before it is due", async () => {
      const doc = await aDocument(member, "Launch");
      await remindAboutDocument(member, doc.id, 10);
      expect(await fireAt(5)).toBe(0);
      expect(await remindersOf(member)).toHaveLength(1);
    });

    it("puts a due reminder in the owner's inbox, with no actor, and deletes it", async () => {
      // Given a reminder about a document, due in 10 minutes
      const doc = await aDocument(member, "Launch");
      const r = await remindAboutDocument(member, doc.id, 10);
      // When the time comes
      expect(await fireAt(11)).toBe(1);
      // Then the reminder became an unread notification
      expect(await remindersOf(member)).toHaveLength(0);
      const [n] = await reminderNotificationsOf(member);
      expect(n).toMatchObject({ documentId: doc.id, actorId: null, readAt: null });
      expect(n?.sourceEventId).toBe(reminderEventId({ id: r.id, remindAt: new Date(r.remindAt) }));
    });

    it("syncs the new notification and the deleted reminder only to the owner", async () => {
      const doc = await aDocument(member, "Launch");
      await remindAboutDocument(member, doc.id, 10);
      const before = await world.syncHead();
      await fireAt(11);
      expect(await syncedSince(before)).toEqual([
        `notification:I:user:${member.id}`,
        `reminder:D:user:${member.id}`,
      ]);
    });

    it("notifies once when fired again by a retry or a second worker", async () => {
      const doc = await aDocument(member, "Launch");
      await remindAboutDocument(member, doc.id, 10);
      await fireAt(11);
      expect(await fireAt(12)).toBe(0);
      expect(await reminderNotificationsOf(member)).toHaveLength(1);
    });

    it("drops a reminder about a deleted document without notifying", async () => {
      const doc = await aDocument(member, "Scratch");
      await remindAboutDocument(member, doc.id, 10);
      await deleteDocument(member.as, world.workspaceId, doc.id);
      expect(await fireAt(11)).toBe(0);
      expect(await reminderNotificationsOf(member)).toHaveLength(0);
      expect(await remindersOf(member)).toHaveLength(0);
    });

    it("drops the reminders of someone who turned reminders off, without notifying", async () => {
      // Given the owner turned reminders off in their inbox preferences
      const issueId = await anIssueIn();
      await remindAboutIssue(world.owner, issueId, 10);
      await updateNotificationPreferences(world.owner.as, { inbox: { reminders: false } });
      // When it is due
      expect(await fireAt(11)).toBe(0);
      // Then nothing reached the inbox, and the reminder is gone all the same
      expect(await reminderNotificationsOf(world.owner)).toHaveLength(0);
      expect(await remindersOf(world.owner)).toHaveLength(0);
    });
  });

  describe("reminder event ids", () => {
    const r = { id: newId(), remindAt: new Date("2027-01-01T09:00:00Z") };

    it("gives the same reminder at the same time the same event id", () => {
      expect(reminderEventId(r)).toBe(reminderEventId({ ...r }));
    });

    it("gives a rescheduled reminder a new event id, so it fires again", () => {
      const rescheduled = { ...r, remindAt: new Date("2027-01-02T09:00:00Z") };
      expect(reminderEventId(r)).not.toBe(reminderEventId(rescheduled));
    });

    it("is a version 8 UUID", () => {
      expect(reminderEventId(r)).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    });
  });
});
