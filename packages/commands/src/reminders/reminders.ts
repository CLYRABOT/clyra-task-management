/**
 * Reminders ("Remind me" on documents and issues). Personal rows: written by their owner, synced
 * only to the owner's `user:` group (ADR-0011). The worker's `reminders.fire` job calls
 * `fireDueReminders`, which turns each due reminder into an inbox notification and deletes it.
 */
import { createHash } from "node:crypto";
import { type Database, schema } from "@clyra/db";
import {
  MAX_REMINDER_DAYS,
  type ReminderTarget,
  type SetReminderInput,
  setReminderSchema,
  type UpdateReminderInput,
  updateReminderSchema,
} from "@clyra/domain";
import { and, asc, eq, lte } from "drizzle-orm";
import { createNotifications } from "../notifications/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedReminder } from "../shared/models.ts";
import { loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { assertVisible } from "../visibility/index.ts";

type ReminderRow = typeof schema.reminder.$inferSelect;

const DAY_MS = 86_400_000;
/** Slack for clocks and slow requests: a time just past still fires, on the next job run. */
const PAST_SLACK_MS = 60_000;

function checkTime(iso: string): Date {
  const at = new Date(iso);
  const now = Date.now();
  if (at.getTime() < now - PAST_SLACK_MS)
    throw new CommandError("validation", "Pick a time in the future", "remindAt");
  if (at.getTime() > now + MAX_REMINDER_DAYS * DAY_MS)
    throw new CommandError("validation", "Reminders can be at most 5 years ahead", "remindAt");
  return at;
}

const targetWhere = (t: ReminderTarget) =>
  t.kind === "issue"
    ? eq(schema.reminder.issueId, t.issueId)
    : eq(schema.reminder.documentId, t.documentId);

const upsertAction = (row: ReminderRow, action: "I" | "U"): PendingAction => ({
  model: MODELS.reminder,
  modelId: row.id,
  action,
  syncGroups: [groups.user(row.userId)],
  data:
    action === "I"
      ? (toSyncedReminder(row) as unknown as Record<string, unknown>)
      : { remindAt: row.remindAt.toISOString(), updatedAt: row.updatedAt.toISOString() },
});

const deleteAction = (row: Pick<ReminderRow, "id" | "userId">): PendingAction => ({
  model: MODELS.reminder,
  modelId: row.id,
  action: "D",
  syncGroups: [groups.user(row.userId)],
});

async function ownReminder(tx: Tx, ctx: CommandContext, workspaceId: string, id: string) {
  const [row] = await tx
    .select()
    .from(schema.reminder)
    .where(
      and(
        eq(schema.reminder.id, id),
        eq(schema.reminder.workspaceId, workspaceId),
        eq(schema.reminder.userId, ctx.principalId),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Reminder not found");
  return row;
}

/**
 * Remind the actor about an issue or document they can see. One reminder per thing: setting
 * another moves the existing one (it keeps its id).
 */
export async function setReminder(
  ctx: CommandContext,
  workspaceId: string,
  input: SetReminderInput,
) {
  const data = parse(setReminderSchema, input);
  const remindAt = checkTime(data.remindAt);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await assertVisible(tx, actor, data.target);
    const [existing] = await tx
      .select()
      .from(schema.reminder)
      .where(and(eq(schema.reminder.userId, ctx.principalId), targetWhere(data.target)))
      .for("update");
    let row: ReminderRow | undefined;
    if (existing) {
      [row] = await tx
        .update(schema.reminder)
        .set({ remindAt, updatedAt: new Date() })
        .where(eq(schema.reminder.id, existing.id))
        .returning();
    } else {
      [row] = await tx
        .insert(schema.reminder)
        .values({
          id: data.id,
          workspaceId,
          userId: ctx.principalId,
          issueId: data.target.kind === "issue" ? data.target.issueId : null,
          documentId: data.target.kind === "document" ? data.target.documentId : null,
          remindAt,
        })
        .onConflictDoNothing()
        .returning();
      // Another request set one for the same thing a moment ago.
      if (!row) throw new CommandError("conflict", "A reminder was just set; try again");
    }
    if (!row) throw new Error("reminder write failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [upsertAction(row, existing ? "U" : "I")],
      ctx.clientTxId ?? null,
    );
    return toSyncedReminder(row);
  });
}

/** Reschedule one of your reminders. */
export async function updateReminder(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateReminderInput,
) {
  const remindAt = checkTime(parse(updateReminderSchema, input).remindAt);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    await ownReminder(tx, ctx, workspaceId, id);
    const [row] = await tx
      .update(schema.reminder)
      .set({ remindAt, updatedAt: new Date() })
      .where(eq(schema.reminder.id, id))
      .returning();
    if (!row) throw new Error("reminder update failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [upsertAction(row, "U")],
      ctx.clientTxId ?? null,
    );
    return toSyncedReminder(row);
  });
}

/** Cancel one of your reminders. Already gone (it fired, or another tab cancelled it) is fine. */
export async function cancelReminder(ctx: CommandContext, workspaceId: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const rows = await tx
      .delete(schema.reminder)
      .where(
        and(
          eq(schema.reminder.id, id),
          eq(schema.reminder.workspaceId, workspaceId),
          eq(schema.reminder.userId, ctx.principalId),
        ),
      )
      .returning({ id: schema.reminder.id, userId: schema.reminder.userId });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      rows.map(deleteAction),
      ctx.clientTxId ?? null,
    );
  });
}

/**
 * The notification's source id for one firing of a reminder. It includes the time, so a reminder
 * rescheduled while it was firing still fires again at its new time (the notification's unique
 * key would otherwise swallow it).
 */
export function reminderEventId(r: Pick<ReminderRow, "id" | "remindAt">): string {
  const h = createHash("sha256")
    .update(`reminder:${r.id}:${r.remindAt.toISOString()}`)
    .digest("hex");
  const variant = ((Number.parseInt(h.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Turn due reminders into inbox notifications, then delete them. Safe to run twice at once or
 * to retry: the notification's unique key keeps one per firing, and a reminder is deleted only
 * if it still has the time that fired. Someone who can no longer see the thing, or turned
 * reminders off in their inbox settings, gets nothing; their reminder is deleted all the same.
 * Internal: the worker calls it as the system. Returns how many notifications it wrote.
 */
export async function fireDueReminders(
  db: Database,
  opts: { now?: Date; batch?: number; rounds?: number; workspaceId?: string } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const batch = opts.batch ?? 200;
  const rounds = opts.rounds ?? 10;
  let fired = 0;
  for (let round = 0; round < rounds; round++) {
    const due = await db
      .select()
      .from(schema.reminder)
      .where(
        and(
          lte(schema.reminder.remindAt, now),
          // Scoping to one workspace is for tests sharing a database; the job fires everything.
          opts.workspaceId ? eq(schema.reminder.workspaceId, opts.workspaceId) : undefined,
        ),
      )
      .orderBy(asc(schema.reminder.remindAt))
      .limit(batch);
    for (const r of due) {
      fired += await createNotifications(db, {
        workspaceId: r.workspaceId,
        sourceEventId: reminderEventId(r),
        actorId: null,
        candidates: [
          {
            userId: r.userId,
            type: "reminder",
            issueId: r.issueId,
            documentId: r.documentId,
            data: { remindAt: r.remindAt.toISOString() },
          },
        ],
      });
      await db.transaction(async (tx) => {
        const gone = await tx
          .delete(schema.reminder)
          .where(and(eq(schema.reminder.id, r.id), eq(schema.reminder.remindAt, r.remindAt)))
          .returning({ id: schema.reminder.id, userId: schema.reminder.userId });
        await appendSyncActions(tx, r.workspaceId, null, gone.map(deleteAction));
      });
    }
    if (due.length < batch) break;
  }
  return fired;
}
