/**
 * Who follows a document (DOC13). The bell lists them and lets anyone who can open the document
 * subscribe themselves or a teammate who can open it too. Rows are personal: each syncs to its
 * subscriber's `user:` group, so the list itself is read here rather than synced.
 */
import { schema } from "@clyra/db";
import { type DocumentSubscriberInput, documentSubscriberSchema } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { documentAccessOf, requireDocument } from "../document-access/index.ts";
import { autoSubscribe, subscriptionAction } from "../shared/auto-subscribe.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { loadActor } from "../shared/policy.ts";
import { appendSyncActions } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

/** People actively subscribed to a document page. */
export async function listDocumentSubscribers(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
): Promise<string[]> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  await requireDocument(ctx.db, actor, documentId, "view");
  const rows = await ctx.db
    .select({ userId: schema.subscription.userId })
    .from(schema.subscription)
    .where(
      and(eq(schema.subscription.documentId, documentId), eq(schema.subscription.active, true)),
    );
  return rows.map((r) => r.userId);
}

/** Subscribe or unsubscribe someone; unsubscribing keeps the row so auto-subscribe leaves it. */
export async function setDocumentSubscriber(
  ctx: CommandContext,
  workspaceId: string,
  documentId: string,
  input: DocumentSubscriberInput,
) {
  const data = parse(documentSubscriberSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { root } = await requireDocument(tx, actor, documentId, "view");
    if (data.subscribed && data.userId !== ctx.principalId) {
      // A teammate can only follow what they can open.
      const them = await loadActor(tx, workspaceId, data.userId).catch(() => null);
      if (!them || (await documentAccessOf(tx, them, root)) === "none")
        throw new CommandError("validation", "They can't open this document", "userId");
    }
    const [existing] = await tx
      .select()
      .from(schema.subscription)
      .where(
        and(
          eq(schema.subscription.userId, data.userId),
          eq(schema.subscription.documentId, documentId),
        ),
      )
      .for("update");
    if (!existing) {
      if (!data.subscribed) return { subscribed: false };
      const actions = await autoSubscribe(tx, workspaceId, { kind: "document", documentId }, [
        { userId: data.userId, reason: "manual" },
      ]);
      await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
      return { subscribed: true };
    }
    if (existing.active === data.subscribed) return { subscribed: data.subscribed };
    const [row] = await tx
      .update(schema.subscription)
      .set({ active: data.subscribed, updatedAt: new Date() })
      .where(eq(schema.subscription.id, existing.id))
      .returning();
    if (!row) throw new Error("update failed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [subscriptionAction(row, "U")],
      ctx.clientTxId ?? null,
    );
    return { subscribed: data.subscribed };
  });
}
