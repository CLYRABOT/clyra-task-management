import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bulkNotifications,
  createNotifications,
  deleteNotification,
  pruneNotifications,
  updateNotification,
} from "../../../index.ts";
import { aWorld, outcome, type Person } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe.skipIf(!url)("Inbox notifications", () => {
  const { db, pool } = createDb(url || "postgres://unused");

  /**
   * A fresh workspace with a member and an issue, so each case sees only its own inbox (bulk
   * actions and pruning work on a whole inbox or workspace).
   */
  async function anInbox() {
    const world = await aWorld(db, "Inbox");
    const member = await world.aPerson("Member");
    const team = await world.aTeam();
    const issue = await world.anIssue(team.id);

    /** A comment notification for `to`, as the worker writes it from one outbox event. */
    const aCommentNotification = (to: Person, createdAt?: Date) =>
      createNotifications(db, {
        workspaceId: world.workspaceId,
        sourceEventId: newId(),
        actorId: null,
        candidates: [{ userId: to.id, type: "issue_comment", issueId: issue.id }],
        ...(createdAt && { createdAt }),
      });
    const inboxOf = (who: Person) =>
      db
        .select()
        .from(schema.notification)
        .where(
          and(
            eq(schema.notification.userId, who.id),
            eq(schema.notification.workspaceId, world.workspaceId),
          ),
        )
        .orderBy(asc(schema.notification.createdAt));
    /** Notification sync actions since `head`, as `action:groups`. */
    const notificationsSynced = async (head: number) =>
      (await world.syncedSince(head))
        .filter((a) => a.model === "notification")
        .map((a) => `${a.action}:${[...a.syncGroups].join(",")}`);

    return { world, member, issueId: issue.id, aCommentNotification, inboxOf, notificationsSynced };
  }

  beforeAll(() => runMigrations(url));
  afterAll(() => pool.end());

  describe("writing notifications for an event", () => {
    it("gives each person one notification per event, for the strongest reason: a mention beats a comment", async () => {
      const { world, member, issueId, inboxOf } = await anInbox();
      // Given an event where the member is both a commenter's subscriber and mentioned
      const written = await createNotifications(db, {
        workspaceId: world.workspaceId,
        sourceEventId: newId(),
        actorId: null,
        candidates: [
          { userId: member.id, type: "issue_comment", issueId },
          { userId: member.id, type: "issue_mentioned", issueId },
        ],
      });
      expect(written).toBe(1);
      expect((await inboxOf(member)).map((n) => n.type)).toEqual(["issue_mentioned"]);
    });

    it("never notifies the person who acted", async () => {
      const { world, issueId, inboxOf } = await anInbox();
      const written = await createNotifications(db, {
        workspaceId: world.workspaceId,
        sourceEventId: newId(),
        actorId: world.owner.id,
        candidates: [{ userId: world.owner.id, type: "issue_comment", issueId }],
      });
      expect(written).toBe(0);
      expect(await inboxOf(world.owner)).toEqual([]);
    });

    it("adds nothing when the same event is processed again (job retry)", async () => {
      const { world, member, issueId, inboxOf } = await anInbox();
      const event = {
        workspaceId: world.workspaceId,
        sourceEventId: newId(),
        actorId: world.owner.id,
        candidates: [{ userId: member.id, type: "issue_comment" as const, issueId }],
      };
      expect(await createNotifications(db, event)).toBe(1);
      // When the job is retried
      expect(await createNotifications(db, event)).toBe(0);
      expect(await inboxOf(member)).toHaveLength(1);
    });

    it("syncs a new notification only to its recipient", async () => {
      const { world, member, issueId, notificationsSynced } = await anInbox();
      const head = await world.syncHead();
      await createNotifications(db, {
        workspaceId: world.workspaceId,
        sourceEventId: newId(),
        actorId: world.owner.id,
        candidates: [
          { userId: member.id, type: "issue_comment", issueId },
          { userId: world.owner.id, type: "issue_comment", issueId },
        ],
      });
      expect(await notificationsSynced(head)).toEqual([`I:user:${member.id}`]);
    });

    it("still notifies when the comment and the actor it refers to are already gone", async () => {
      const { world, issueId } = await anInbox();
      const sourceEventId = newId();
      // Given an event whose comment and actor no longer exist
      const written = await createNotifications(db, {
        workspaceId: world.workspaceId,
        sourceEventId,
        actorId: newId(),
        candidates: [
          { userId: world.owner.id, type: "issue_comment", issueId, commentId: newId() },
        ],
      });
      // Then the notification is written, pointing at the issue only
      expect(written).toBe(1);
      const [row] = await db
        .select()
        .from(schema.notification)
        .where(eq(schema.notification.sourceEventId, sourceEventId));
      expect(row).toMatchObject({ commentId: null, actorId: null, issueId });
    });
  });

  describe("handling one notification", () => {
    it("lets the recipient mark it read", async () => {
      const { world, member, aCommentNotification, inboxOf } = await anInbox();
      await aCommentNotification(member);
      const [n] = await inboxOf(member);
      const read = await updateNotification(member.as, world.workspaceId, n?.id ?? "", {
        readAt: new Date().toISOString(),
      });
      expect(read.readAt).not.toBeNull();
    });

    it("lets the recipient snooze it until a time, marking it unread again", async () => {
      const { world, member, aCommentNotification, inboxOf } = await anInbox();
      await aCommentNotification(member);
      const [n] = await inboxOf(member);
      await updateNotification(member.as, world.workspaceId, n?.id ?? "", {
        readAt: new Date().toISOString(),
      });
      const until = new Date(Date.now() + HOUR).toISOString();
      const snoozed = await updateNotification(member.as, world.workspaceId, n?.id ?? "", {
        readAt: null,
        snoozedUntil: until,
      });
      expect(snoozed.readAt).toBeNull();
      expect(Date.parse(snoozed.snoozedUntil ?? "")).toBe(Date.parse(until));
    });

    it("hides someone else's notification: changing or deleting it is not found", async () => {
      const { world, member, aCommentNotification, inboxOf } = await anInbox();
      await aCommentNotification(member);
      const [n] = await inboxOf(member);
      const id = n?.id ?? "";
      expect(
        await outcome(
          updateNotification(world.owner.as, world.workspaceId, id, {
            readAt: new Date().toISOString(),
          }),
        ),
      ).toBe("not_found");
      expect(await outcome(deleteNotification(world.owner.as, world.workspaceId, id))).toBe(
        "not_found",
      );
      expect(await inboxOf(member)).toHaveLength(1);
    });

    it("deletes it for the recipient and syncs the delete only to them", async () => {
      const { world, member, aCommentNotification, inboxOf, notificationsSynced } = await anInbox();
      await aCommentNotification(member);
      const [n] = await inboxOf(member);
      const head = await world.syncHead();
      await deleteNotification(member.as, world.workspaceId, n?.id ?? "");
      expect(await inboxOf(member)).toEqual([]);
      expect(await notificationsSynced(head)).toEqual([`D:user:${member.id}`]);
    });
  });

  describe("bulk actions on the inbox", () => {
    /** An inbox with three notifications, the first of them snoozed for an hour. */
    async function anInboxWithOneSnoozed() {
      const inbox = await anInbox();
      const { world, member, aCommentNotification, inboxOf } = inbox;
      await aCommentNotification(member, new Date(Date.now() - 3 * HOUR));
      await aCommentNotification(member, new Date(Date.now() - 2 * HOUR));
      await aCommentNotification(member, new Date(Date.now() - HOUR));
      const [snoozed] = await inboxOf(member);
      await updateNotification(member.as, world.workspaceId, snoozed?.id ?? "", {
        snoozedUntil: new Date(Date.now() + HOUR).toISOString(),
      });
      return { ...inbox, snoozedId: snoozed?.id ?? "" };
    }

    it("marks everything showing as read, leaving snoozed ones unread", async () => {
      const { world, member, inboxOf, snoozedId } = await anInboxWithOneSnoozed();
      expect(await bulkNotifications(member.as, world.workspaceId, { action: "readAll" })).toEqual({
        count: 2,
      });
      const rows = await inboxOf(member);
      expect(rows.filter((n) => n.readAt)).toHaveLength(2);
      expect(rows.find((n) => n.id === snoozedId)?.readAt).toBeNull();
    });

    it("deletes the read notifications and keeps the snoozed one", async () => {
      const { world, member, inboxOf, snoozedId } = await anInboxWithOneSnoozed();
      await bulkNotifications(member.as, world.workspaceId, { action: "readAll" });
      expect(
        await bulkNotifications(member.as, world.workspaceId, { action: "deleteRead" }),
      ).toEqual({ count: 2 });
      expect((await inboxOf(member)).map((n) => n.id)).toEqual([snoozedId]);
    });

    it("deletes everything, snoozed included", async () => {
      const { world, member, inboxOf } = await anInboxWithOneSnoozed();
      expect(
        await bulkNotifications(member.as, world.workspaceId, { action: "deleteAll" }),
      ).toEqual({ count: 3 });
      expect(await inboxOf(member)).toEqual([]);
    });
  });

  describe("pruning old notifications", () => {
    it("drops notifications past the retention age, syncing the delete to their owner", async () => {
      const { world, member, aCommentNotification, inboxOf, notificationsSynced } = await anInbox();
      // Given a 100-day-old notification and a fresh one
      await aCommentNotification(member, new Date(Date.now() - 100 * DAY));
      await aCommentNotification(member);
      const [, fresh] = await inboxOf(member);
      const head = await world.syncHead();
      await pruneNotifications(db, { maxPerUser: 50, workspaceId: world.workspaceId });
      expect((await inboxOf(member)).map((n) => n.id)).toEqual([fresh?.id]);
      expect(await notificationsSynced(head)).toEqual([`D:user:${member.id}`]);
    });

    it("keeps only the newest ones of a person over the cap", async () => {
      const { world, member, aCommentNotification, inboxOf, notificationsSynced } = await anInbox();
      // Given an old one and three recent ones, with a cap of 2 per person
      await aCommentNotification(member, new Date(Date.now() - 100 * DAY));
      await aCommentNotification(member, new Date(Date.now() - 3 * HOUR));
      await aCommentNotification(member, new Date(Date.now() - 2 * HOUR));
      await aCommentNotification(member, new Date(Date.now() - HOUR));
      const [, , second, newest] = await inboxOf(member);
      const head = await world.syncHead();
      await pruneNotifications(db, { maxPerUser: 2, workspaceId: world.workspaceId });
      // Then the old one goes for its age and one more for the cap
      expect((await inboxOf(member)).map((n) => n.id)).toEqual([second?.id, newest?.id]);
      expect(await notificationsSynced(head)).toEqual([
        `D:user:${member.id}`,
        `D:user:${member.id}`,
      ]);
    });
  });
});
