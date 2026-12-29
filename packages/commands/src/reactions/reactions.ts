import { schema } from "@clyra/db";
import { type ReactionInput, reactionSchema } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedReaction } from "../shared/models.ts";
import { authorize, can, loadActor, refuseArchived, refuseRetired } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

/** React to an issue. Anyone who can see the issue may react (guests included). */
export async function createReaction(
  ctx: CommandContext,
  workspaceId: string,
  input: ReactionInput,
) {
  const data = parse(reactionSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      const [issue] = await tx
        .select({ teamId: schema.issue.teamId, archivedAt: schema.issue.archivedAt })
        .from(schema.issue)
        .where(
          and(
            eq(schema.issue.id, data.issueId),
            eq(schema.issue.workspaceId, workspaceId),
            isNull(schema.issue.deletedAt),
          ),
        )
        // Holds off a concurrent team move, so the reaction syncs to the team that has the issue.
        .for("share");
      if (!issue) throw new CommandError("not_found", "Issue not found");
      authorize(actor, "issue.read", { teamId: issue.teamId });
      refuseRetired(actor, issue.teamId);
      refuseArchived(issue);
      const [row] = await tx
        .insert(schema.issueReaction)
        .values({ ...data, workspaceId, userId: ctx.principalId })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.issueReaction,
            modelId: row.id,
            action: "I",
            syncGroups: [groups.team(issue.teamId)],
            data: toSyncedReaction(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedReaction(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "You already reacted with this");
    throw e;
  }
}

/**
 * Remove one of your own reactions, under the same rules as adding one: the issue must still be
 * visible to you, live, and not archived, on a team that isn't retired.
 */
export async function deleteReaction(ctx: CommandContext, workspaceId: string, reactionId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [row] = await tx
      .select({
        reaction: schema.issueReaction,
        teamId: schema.issue.teamId,
        archivedAt: schema.issue.archivedAt,
      })
      .from(schema.issueReaction)
      .innerJoin(schema.issue, eq(schema.issue.id, schema.issueReaction.issueId))
      .where(
        and(
          eq(schema.issueReaction.id, reactionId),
          eq(schema.issueReaction.workspaceId, workspaceId),
          isNull(schema.issue.deletedAt),
        ),
      )
      .for("share", { of: schema.issue });
    // Someone else's reaction, or one on an issue you can't see, looks the same as a missing one.
    if (
      !row ||
      row.reaction.userId !== ctx.principalId ||
      !can(actor, "issue.read", { teamId: row.teamId })
    )
      throw new CommandError("not_found", "Reaction not found");
    refuseRetired(actor, row.teamId);
    refuseArchived(row);
    await tx.delete(schema.issueReaction).where(eq(schema.issueReaction.id, reactionId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.issueReaction,
          modelId: reactionId,
          action: "D",
          syncGroups: [groups.team(row.teamId)],
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
