/**
 * The inbox (ADR-0011). Notifications are written by the worker's fan-out through
 * `createNotifications`, and changed by their owner (read, snooze, delete). They sync only to
 * the owner's `user:` group.
 */
import { type Database, schema } from "@clyra/db";
import {
  type BulkNotificationInput,
  bulkNotificationSchema,
  mergeNotificationPreferences,
  NOTIFICATION_CATEGORY,
  NOTIFICATION_PRECEDENCE,
  type NotificationPreferences,
  type NotificationPreferencesPatch,
  type NotificationType,
  newId,
  notificationPreferencesPatchSchema,
  readNotificationPreferences,
  type SubscriptionTarget,
  type UpdateNotificationInput,
  updateNotificationSchema,
} from "@clyra/domain";
import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedNotification } from "../shared/models.ts";
import { type Actor, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { assertVisible } from "../visibility/index.ts";

type NotificationRow = typeof schema.notification.$inferSelect;

/** Something a person may be told about, before the fan-out filters and ranks it. */
export type NotificationCandidate = {
  userId: string;
  type: NotificationType;
  issueId?: string | null;
  commentId?: string | null;
  projectId?: string | null;
  initiativeId?: string | null;
  projectUpdateId?: string | null;
  initiativeUpdateId?: string | null;
  documentId?: string | null;
  data?: Record<string, unknown>;
};

const insertAction = (row: NotificationRow): PendingAction => ({
  model: MODELS.notification,
  modelId: row.id,
  action: "I",
  syncGroups: [groups.user(row.userId)],
  data: toSyncedNotification(row) as unknown as Record<string, unknown>,
});

const rank = (type: NotificationType) => {
  const i = NOTIFICATION_PRECEDENCE.indexOf(type);
  return i === -1 ? NOTIFICATION_PRECEDENCE.length : i;
};

function targetOf(c: NotificationCandidate): SubscriptionTarget | null {
  if (c.issueId) return { kind: "issue", issueId: c.issueId };
  if (c.projectId) return { kind: "project", projectId: c.projectId };
  if (c.initiativeId) return { kind: "initiative", initiativeId: c.initiativeId };
  if (c.documentId) return { kind: "document", documentId: c.documentId };
  return null;
}

async function canSee(tx: Tx, actor: Actor, target: SubscriptionTarget | null) {
  if (!target) return true;
  try {
    await assertVisible(tx, actor, target);
    return true;
  } catch (e) {
    if (e instanceof CommandError) return false;
    throw e;
  }
}

/**
 * Write the notifications for one outbox event: at most one per person (the highest-ranked
 * reason they have), never to the person who acted, only about things they can still see, and
 * only for categories they keep on. Idempotent: a retried job finds its rows and adds none.
 * Internal: the worker calls it as the system, not on anyone's behalf. Returns the count written.
 */
export async function createNotifications(
  db: Database,
  input: {
    workspaceId: string;
    sourceEventId: string;
    actorId: string | null;
    candidates: readonly NotificationCandidate[];
    createdAt?: Date;
  },
): Promise<number> {
  const byUser = new Map<string, NotificationCandidate[]>();
  for (const c of input.candidates) {
    if (c.userId === input.actorId) continue;
    byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c]);
  }
  if (byUser.size === 0) return 0;
  return db.transaction(async (tx) => {
    const prefs = new Map(
      (
        await tx
          .select({ id: schema.user.id, prefs: schema.user.notificationPreferences })
          .from(schema.user)
          .where(inArray(schema.user.id, [...byUser.keys()]))
      ).map((u) => [u.id, readNotificationPreferences(u.prefs)]),
    );
    const values: (typeof schema.notification.$inferInsert)[] = [];
    for (const [userId, candidates] of byUser) {
      let actor: Actor;
      try {
        actor = await loadActor(tx, input.workspaceId, userId);
      } catch (e) {
        if (e instanceof CommandError) continue; // Not a member (any more).
        throw e;
      }
      const allowed = (c: NotificationCandidate) => {
        const category = NOTIFICATION_CATEGORY[c.type];
        return category === null || (prefs.get(userId)?.inbox[category] ?? true);
      };
      const ranked = candidates.filter(allowed).sort((a, b) => rank(a.type) - rank(b.type));
      let chosen: NotificationCandidate | undefined;
      for (const c of ranked)
        if (await canSee(tx, actor, targetOf(c))) {
          chosen = c;
          break;
        }
      if (!chosen) continue;
      values.push({
        id: newId(),
        workspaceId: input.workspaceId,
        userId,
        actorId: input.actorId,
        type: chosen.type,
        issueId: chosen.issueId ?? null,
        commentId: chosen.commentId ?? null,
        projectId: chosen.projectId ?? null,
        initiativeId: chosen.initiativeId ?? null,
        projectUpdateId: chosen.projectUpdateId ?? null,
        initiativeUpdateId: chosen.initiativeUpdateId ?? null,
        documentId: chosen.documentId ?? null,
        data: chosen.data ?? {},
        sourceEventId: input.sourceEventId,
        ...(input.createdAt && { createdAt: input.createdAt }),
      });
    }
    if (values.length === 0) return 0;
    await dropDanglingRefs(tx, values);
    const rows = await tx
      .insert(schema.notification)
      .values(values)
      .onConflictDoNothing()
      .returning();
    await appendSyncActions(tx, input.workspaceId, input.actorId, rows.map(insertAction));
    return rows.length;
  });
}

/**
 * The event may be older than its rows: a comment or update deleted, or an actor gone, since. A
 * foreign key to them would fail the insert on every retry, so those refs become null.
 */
async function dropDanglingRefs(tx: Tx, values: (typeof schema.notification.$inferInsert)[]) {
  const existing = async (
    table:
      | typeof schema.comment
      | typeof schema.projectUpdate
      | typeof schema.initiativeUpdate
      | typeof schema.principal,
    ids: (string | null | undefined)[],
  ) => {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (wanted.length === 0) return new Set<string>();
    const rows = await tx.select({ id: table.id }).from(table).where(inArray(table.id, wanted));
    return new Set(rows.map((r) => r.id));
  };
  const comments = await existing(
    schema.comment,
    values.map((v) => v.commentId),
  );
  const projectUpdates = await existing(
    schema.projectUpdate,
    values.map((v) => v.projectUpdateId),
  );
  const initiativeUpdates = await existing(
    schema.initiativeUpdate,
    values.map((v) => v.initiativeUpdateId),
  );
  const actors = await existing(
    schema.principal,
    values.map((v) => v.actorId),
  );
  for (const v of values) {
    if (v.commentId && !comments.has(v.commentId)) v.commentId = null;
    if (v.projectUpdateId && !projectUpdates.has(v.projectUpdateId)) v.projectUpdateId = null;
    if (v.initiativeUpdateId && !initiativeUpdates.has(v.initiativeUpdateId))
      v.initiativeUpdateId = null;
    if (v.actorId && !actors.has(v.actorId)) v.actorId = null;
  }
}

async function ownNotification(tx: Tx, ctx: CommandContext, workspaceId: string, id: string) {
  const [row] = await tx
    .select()
    .from(schema.notification)
    .where(
      and(
        eq(schema.notification.id, id),
        eq(schema.notification.workspaceId, workspaceId),
        eq(schema.notification.userId, ctx.principalId),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Notification not found");
  return row;
}

/** Mark read or unread, snooze or wake one of your notifications. */
export async function updateNotification(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateNotificationInput,
) {
  const data = parse(updateNotificationSchema, input);
  return ctx.db.transaction(async (tx) => {
    await ownNotification(tx, ctx, workspaceId, id);
    const set: Partial<NotificationRow> = {};
    if (data.readAt !== undefined) set.readAt = data.readAt ? new Date(data.readAt) : null;
    if (data.snoozedUntil !== undefined)
      set.snoozedUntil = data.snoozedUntil ? new Date(data.snoozedUntil) : null;
    const [row] = await tx
      .update(schema.notification)
      .set(set)
      .where(eq(schema.notification.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    const synced = toSyncedNotification(row);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.notification,
          modelId: id,
          action: "U",
          syncGroups: [groups.user(ctx.principalId)],
          data: {
            ...(data.readAt !== undefined && { readAt: synced.readAt }),
            ...(data.snoozedUntil !== undefined && { snoozedUntil: synced.snoozedUntil }),
          },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return synced;
  });
}

export async function deleteNotification(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    await ownNotification(tx, ctx, workspaceId, id);
    await tx.delete(schema.notification).where(eq(schema.notification.id, id));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.notification,
          modelId: id,
          action: "D",
          syncGroups: [groups.user(ctx.principalId)],
          data: null,
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/**
 * Whole-inbox actions on your own notifications: mark every showing one read (snoozed ones stay
 * as they are, like the list), delete every read one, or delete them all.
 */
export async function bulkNotifications(
  ctx: CommandContext,
  workspaceId: string,
  input: BulkNotificationInput,
) {
  const { action } = parse(bulkNotificationSchema, input);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const mine = and(
      eq(schema.notification.workspaceId, workspaceId),
      eq(schema.notification.userId, ctx.principalId),
    );
    const group = [groups.user(ctx.principalId)];
    let actions: PendingAction[];
    if (action === "readAll") {
      const now = new Date();
      const rows = await tx
        .update(schema.notification)
        .set({ readAt: now })
        .where(
          and(
            mine,
            isNull(schema.notification.readAt),
            or(
              isNull(schema.notification.snoozedUntil),
              lte(schema.notification.snoozedUntil, now),
            ),
          ),
        )
        .returning({ id: schema.notification.id });
      actions = rows.map((r) => ({
        model: MODELS.notification,
        modelId: r.id,
        action: "U",
        syncGroups: group,
        data: { readAt: now.toISOString() },
      }));
    } else {
      const rows = await tx
        .delete(schema.notification)
        .where(action === "deleteAll" ? mine : and(mine, isNotNull(schema.notification.readAt)))
        .returning({ id: schema.notification.id });
      actions = rows.map((r) => ({
        model: MODELS.notification,
        modelId: r.id,
        action: "D",
        syncGroups: group,
        data: null,
      }));
    }
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return { count: actions.length };
  });
}

export const NOTIFICATION_RETENTION = {
  maxAgeDays: 90,
  maxPerUser: 2000,
  /** Rows per transaction. */
  batch: 2000,
  /** Transactions per run: a backlog bigger than batch × rounds clears over the next days. */
  rounds: 20,
} as const;

type Doomed = { id: string; workspace_id: string; user_id: string };

/** Delete these rows' sync twins for their owners' clients, workspace by workspace in id order. */
async function syncDeletes(tx: Tx, rows: readonly Doomed[]) {
  const byWorkspace = new Map<string, PendingAction[]>();
  for (const r of rows) {
    const list = byWorkspace.get(r.workspace_id) ?? [];
    list.push({
      model: MODELS.notification,
      modelId: r.id,
      action: "D",
      syncGroups: [groups.user(r.user_id)],
      data: null,
    });
    byWorkspace.set(r.workspace_id, list);
  }
  // A fixed order, so two transactions never take workspace locks in opposite orders.
  for (const ws of [...byWorkspace.keys()].sort())
    await appendSyncActions(tx, ws, null, byWorkspace.get(ws) ?? []);
}

/**
 * Drop notifications older than the retention window, or past the newest `maxPerUser` of a
 * person, with delete actions so open clients drop them too. Works in small transactions that
 * skip rows someone is changing right now; a rerun only finds what's left.
 */
export async function pruneNotifications(
  db: Database,
  opts: {
    maxAgeDays?: number;
    maxPerUser?: number;
    batch?: number;
    rounds?: number;
    workspaceId?: string;
  } = {},
): Promise<number> {
  const { maxAgeDays, maxPerUser, batch, rounds } = { ...NOTIFICATION_RETENTION, ...opts };
  // Scoping to one workspace is for tests sharing a database; the job prunes everything.
  const inScope = opts.workspaceId ? sql`and workspace_id = ${opts.workspaceId}` : sql``;
  const run = async (query: ReturnType<typeof sql>) =>
    db.transaction(async (tx) => {
      const doomed = await tx.execute<Doomed>(query);
      await syncDeletes(tx, doomed.rows);
      return doomed.rows.length;
    });
  let total = 0;
  // Too old: the newest-first user index serves the scan from the old end.
  for (let i = 0; i < rounds; i++) {
    const n = await run(sql`
      delete from notification where id in (
        select id from notification
        where created_at < now() - make_interval(days => ${maxAgeDays}) ${inScope}
        limit ${batch}
        for update skip locked
      )
      returning id, workspace_id, user_id`);
    total += n;
    if (n < batch) break;
  }
  // Too many: only people over the cap are ranked.
  for (let i = 0; i < rounds; i++) {
    const n = await run(sql`
      delete from notification where id in (
        select id from (
          select n.id, row_number() over (
            partition by n.user_id order by n.created_at desc, n.id desc
          ) as rank
          from notification n
          where n.user_id in (
            select user_id from notification where true ${inScope}
            group by user_id having count(*) > ${maxPerUser}
          ) ${inScope}
        ) ranked
        where rank > ${maxPerUser}
        limit ${batch}
      )
      returning id, workspace_id, user_id`);
    total += n;
    if (n < batch) break;
  }
  return total;
}

/** Your notification settings, with defaults for anything never set. */
export async function getNotificationPreferences(
  db: Database,
  userId: string,
): Promise<NotificationPreferences> {
  const [row] = await db
    .select({ prefs: schema.user.notificationPreferences })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return readNotificationPreferences(row?.prefs);
}

/** Change some of your notification settings; returns them all. */
export async function updateNotificationPreferences(
  ctx: CommandContext,
  input: NotificationPreferencesPatch,
): Promise<NotificationPreferences> {
  const patch = parse(notificationPreferencesPatchSchema, input);
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ prefs: schema.user.notificationPreferences })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId))
      .for("update");
    if (!row) throw new CommandError("not_found", "User not found");
    const next = mergeNotificationPreferences(readNotificationPreferences(row.prefs), patch);
    await tx
      .update(schema.user)
      .set({ notificationPreferences: next, updatedAt: new Date() })
      .where(eq(schema.user.id, ctx.principalId));
    return next;
  });
}
