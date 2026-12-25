/**
 * Auto-subscribe: the subscription rows other commands (issues, comments, projects, initiatives,
 * rich docs) add in their own transaction. Kept apart from subscriptions.ts, whose visibility
 * checks import those commands, so they can use it without an import cycle.
 */
import { schema } from "@clyra/db";
import { newId, type SubscriptionReason, type SubscriptionTarget } from "@clyra/domain";
import type { Tx } from "./context.ts";
import { MODELS, toSyncedSubscription } from "./models.ts";
import { groups, type PendingAction } from "./sync.ts";

export function targetColumns(target: SubscriptionTarget) {
  return {
    issueId: target.kind === "issue" ? target.issueId : null,
    projectId: target.kind === "project" ? target.projectId : null,
    initiativeId: target.kind === "initiative" ? target.initiativeId : null,
    documentId: target.kind === "document" ? target.documentId : null,
  };
}

export const subscriptionAction = (
  row: typeof schema.subscription.$inferSelect,
  action: "I" | "U",
): PendingAction => ({
  model: MODELS.subscription,
  modelId: row.id,
  action,
  syncGroups: [groups.user(row.userId)],
  data: toSyncedSubscription(row) as unknown as Record<string, unknown>,
});

/**
 * Subscribes people as a side effect of another write (creating, assigning, mentioning), in
 * that write's transaction. Anyone who already has a row keeps it untouched, so an explicit
 * unsubscribe sticks. Callers pass only people who can see the target. Returns the sync actions
 * for the caller to append with its own.
 */
export async function autoSubscribe(
  tx: Tx,
  workspaceId: string,
  target: SubscriptionTarget,
  people: readonly { userId: string | null | undefined; reason: SubscriptionReason }[],
): Promise<PendingAction[]> {
  const seen = new Set<string>();
  const values = [];
  for (const p of people) {
    if (!p.userId || seen.has(p.userId)) continue;
    seen.add(p.userId);
    values.push({
      id: newId(),
      workspaceId,
      userId: p.userId,
      reason: p.reason,
      ...targetColumns(target),
    });
  }
  if (values.length === 0) return [];
  const rows = await tx
    .insert(schema.subscription)
    .values(values)
    .onConflictDoNothing()
    .returning();
  return rows.map((row) => subscriptionAction(row, "I"));
}
