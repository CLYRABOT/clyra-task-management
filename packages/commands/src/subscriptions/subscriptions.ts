/**
 * Subscriptions (who follows an issue, project or initiative) and team notification settings.
 * Both are personal: written only by their owner (or auto-subscribe inside another command) and
 * synced to the owner's `user:` group. The notification fan-out reads them from the database.
 */
import { schema } from "@clyra/db";
import {
  type CreateSubscriptionInput,
  type CreateTeamNotificationSettingInput,
  createSubscriptionSchema,
  createTeamNotificationSettingSchema,
  type SubscriptionTarget,
  type UpdateSubscriptionInput,
  type UpdateTeamNotificationSettingInput,
  updateSubscriptionSchema,
  updateTeamNotificationSettingSchema,
} from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import { subscriptionAction, targetColumns } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedSubscription, toSyncedTeamNotificationSetting } from "../shared/models.ts";
import { loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { assertVisible } from "../visibility/index.ts";

async function ownSubscription(tx: Tx, ctx: CommandContext, workspaceId: string, id: string) {
  const [row] = await tx
    .select()
    .from(schema.subscription)
    .where(
      and(
        eq(schema.subscription.id, id),
        eq(schema.subscription.workspaceId, workspaceId),
        eq(schema.subscription.userId, ctx.principalId),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Subscription not found");
  return row;
}

/** Follow something by hand. A second row for the same target is a conflict. */
export async function createSubscription(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateSubscriptionInput,
) {
  const data = parse(createSubscriptionSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      await assertVisible(tx, actor, data.target);
      // The replica may not have the row auto-subscribe just wrote (or knows it inactive):
      // subscribing then turns that row on instead of failing.
      const cols = targetColumns(data.target);
      const [existing] = await tx
        .select()
        .from(schema.subscription)
        .where(
          and(
            eq(schema.subscription.userId, ctx.principalId),
            cols.issueId
              ? eq(schema.subscription.issueId, cols.issueId)
              : cols.projectId
                ? eq(schema.subscription.projectId, cols.projectId)
                : cols.documentId
                  ? eq(schema.subscription.documentId, cols.documentId)
                  : eq(schema.subscription.initiativeId, cols.initiativeId ?? ""),
          ),
        )
        .for("update");
      if (existing) {
        if (existing.active) return toSyncedSubscription(existing);
        const [on] = await tx
          .update(schema.subscription)
          .set({ active: true, updatedAt: new Date() })
          .where(eq(schema.subscription.id, existing.id))
          .returning();
        if (!on) throw new Error("update failed");
        await appendSyncActions(
          tx,
          workspaceId,
          ctx.principalId,
          [subscriptionAction(on, "U")],
          ctx.clientTxId ?? null,
        );
        return toSyncedSubscription(on);
      }
      const [row] = await tx
        .insert(schema.subscription)
        .values({
          id: data.id,
          workspaceId,
          userId: ctx.principalId,
          reason: "manual",
          ...cols,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [subscriptionAction(row, "I")],
        ctx.clientTxId ?? null,
      );
      return toSyncedSubscription(row);
    })
    .catch((e: unknown) => {
      if (isUniqueViolation(e)) throw new CommandError("conflict", "Already subscribed");
      throw e;
    });
}

/** Subscribe again, or unsubscribe (kept as inactive so auto-subscribe respects it). */
export async function updateSubscription(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateSubscriptionInput,
) {
  const data = parse(updateSubscriptionSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await ownSubscription(tx, ctx, workspaceId, id);
    // Re-subscribing needs access; unsubscribing never does.
    if (data.active && !prev.active) {
      const target: SubscriptionTarget = prev.issueId
        ? { kind: "issue", issueId: prev.issueId }
        : prev.projectId
          ? { kind: "project", projectId: prev.projectId }
          : prev.documentId
            ? { kind: "document", documentId: prev.documentId }
            : { kind: "initiative", initiativeId: prev.initiativeId ?? "" };
      await assertVisible(tx, actor, target);
    }
    const [row] = await tx
      .update(schema.subscription)
      .set({ active: data.active, updatedAt: new Date() })
      .where(eq(schema.subscription.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [subscriptionAction(row, "U")],
      ctx.clientTxId ?? null,
    );
    return toSyncedSubscription(row);
  });
}

const settingAction = (
  row: typeof schema.teamNotificationSetting.$inferSelect,
  action: "I" | "U",
): PendingAction => ({
  model: MODELS.teamNotificationSetting,
  modelId: row.id,
  action,
  syncGroups: [groups.user(row.userId)],
  data: toSyncedTeamNotificationSetting(row) as unknown as Record<string, unknown>,
});

/** First change to a team's bell menu creates the row; one per person per team. */
export async function createTeamNotificationSetting(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateTeamNotificationSettingInput,
) {
  const data = parse(createTeamNotificationSettingSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      if (!actor.teamIds.has(data.teamId))
        throw new CommandError("not_found", "Team not found", "teamId");
      const [row] = await tx
        .insert(schema.teamNotificationSetting)
        .values({
          id: data.id,
          workspaceId,
          userId: ctx.principalId,
          teamId: data.teamId,
          issueAdded: data.issueAdded,
          issueDone: data.issueDone,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [settingAction(row, "I")],
        ctx.clientTxId ?? null,
      );
      return toSyncedTeamNotificationSetting(row);
    })
    .catch((e: unknown) => {
      if (isUniqueViolation(e))
        throw new CommandError("conflict", "This team's settings already exist");
      throw e;
    });
}

export async function updateTeamNotificationSetting(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateTeamNotificationSettingInput,
) {
  const data = parse(updateTeamNotificationSettingSchema, input);
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const [prev] = await tx
      .select()
      .from(schema.teamNotificationSetting)
      .where(
        and(
          eq(schema.teamNotificationSetting.id, id),
          eq(schema.teamNotificationSetting.workspaceId, workspaceId),
          eq(schema.teamNotificationSetting.userId, ctx.principalId),
        ),
      )
      .for("update");
    if (!prev) throw new CommandError("not_found", "Settings not found");
    const [row] = await tx
      .update(schema.teamNotificationSetting)
      .set({
        issueAdded: data.issueAdded ?? prev.issueAdded,
        issueDone: data.issueDone ?? prev.issueDone,
        updatedAt: new Date(),
      })
      .where(eq(schema.teamNotificationSetting.id, id))
      .returning();
    if (!row) throw new Error("update failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [settingAction(row, "U")],
      ctx.clientTxId ?? null,
    );
    return toSyncedTeamNotificationSetting(row);
  });
}
