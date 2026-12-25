/** Make a team private or public (T7): access, cleanup and sync in one transaction. */
import { schema } from "@clyra/db";
import { newId, type SyncedTeam } from "@clyra/domain";
import { and, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit/index.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { historyAction } from "../shared/issue-history.ts";
import { MODELS, toSyncedTeam } from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { groupChange } from "../states/index.ts";
import { hasPublicSubTeam, parentIsPrivate } from "../team-hierarchy/index.ts";

/**
 * Workspace admins and team owners. Going private:
 * - only team members keep access: everyone else's open sessions drop the team live;
 * - non-members are unassigned from the team's issues (recorded in issue history) and lose their
 *   subscriptions to them;
 * - the person converting becomes a team owner, so the team is never left without one who can
 *   undo it;
 * - self-joining closes (private teams are invite-only).
 * Going public gives every member but guests access again.
 */
export async function setTeamVisibility(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { private: boolean },
): Promise<SyncedTeam> {
  const { private: makePrivate } = parse(z.object({ private: z.boolean() }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId });
    const [prev] = await tx
      .select()
      .from(schema.team)
      .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
      .for("update");
    if (!prev) throw new CommandError("not_found", "Team not found");
    if (prev.private === makePrivate) return toSyncedTeam(prev);
    // T21: a private parent keeps everything under it private.
    if (!makePrivate && (await parentIsPrivate(tx, teamId)))
      throw new CommandError(
        "validation",
        "Its parent team is private, so this team stays private",
      );
    if (makePrivate && (await hasPublicSubTeam(tx, teamId)))
      throw new CommandError("validation", "Make its sub-teams private first");

    const [team] = await tx
      .update(schema.team)
      .set({
        private: makePrivate,
        ...(makePrivate && { joinPolicy: "invite" as const }),
        updatedAt: new Date(),
      })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    const actions: PendingAction[] = [];
    const teamGroup = [groups.team(teamId)];

    if (makePrivate) {
      const [mine] = await tx
        .select()
        .from(schema.teamMember)
        .where(
          and(
            eq(schema.teamMember.teamId, teamId),
            eq(schema.teamMember.principalId, ctx.principalId),
          ),
        );
      if (!mine) {
        const [tm] = await tx
          .insert(schema.teamMember)
          .values({
            id: newId(),
            teamId,
            principalId: ctx.principalId,
            workspaceId,
            role: "owner",
          })
          .returning();
        if (tm)
          actions.push({
            model: MODELS.teamMember,
            modelId: tm.id,
            action: "I",
            syncGroups: teamGroup,
            data: { id: tm.id, workspaceId, teamId, principalId: tm.principalId, role: tm.role },
          });
      } else if (mine.role !== "owner") {
        await tx
          .update(schema.teamMember)
          .set({ role: "owner" })
          .where(eq(schema.teamMember.id, mine.id));
        actions.push({
          model: MODELS.teamMember,
          modelId: mine.id,
          action: "U",
          syncGroups: teamGroup,
          data: { role: "owner" },
        });
      }
      const memberIds = (
        await tx
          .select({ id: schema.teamMember.principalId })
          .from(schema.teamMember)
          .where(eq(schema.teamMember.teamId, teamId))
      ).map((m) => m.id);

      // Read who was assigned first: history records the previous assignee.
      const unassigned = await tx
        .select({ id: schema.issue.id, assigneeId: schema.issue.assigneeId })
        .from(schema.issue)
        .where(
          and(
            eq(schema.issue.teamId, teamId),
            isNull(schema.issue.deletedAt),
            isNotNull(schema.issue.assigneeId),
            notInArray(schema.issue.assigneeId, memberIds),
          ),
        )
        .for("update");
      if (unassigned.length)
        await tx
          .update(schema.issue)
          .set({ assigneeId: null, updatedAt: new Date() })
          .where(
            inArray(
              schema.issue.id,
              unassigned.map((i) => i.id),
            ),
          );
      for (const { id, assigneeId } of unassigned) {
        actions.push({
          model: MODELS.issue,
          modelId: id,
          action: "U",
          syncGroups: teamGroup,
          data: { assigneeId: null },
        });
        const history = {
          id: newId(),
          workspaceId,
          issueId: id,
          actorId: ctx.principalId,
          kind: "updated",
          changes: { assigneeId: { from: assigneeId, to: null } },
        };
        await tx.insert(schema.issueHistory).values(history);
        actions.push(historyAction(workspaceId, teamId, history));
      }

      const teamIssues = tx
        .select({ id: schema.issue.id })
        .from(schema.issue)
        .where(eq(schema.issue.teamId, teamId));
      const dropped = await tx
        .delete(schema.subscription)
        .where(
          and(
            inArray(schema.subscription.issueId, teamIssues),
            notInArray(schema.subscription.userId, memberIds),
          ),
        )
        .returning({ id: schema.subscription.id });
      for (const { id } of dropped)
        actions.push({
          model: MODELS.subscription,
          modelId: id,
          action: "D",
          syncGroups: teamGroup,
        });
    }

    // Members already hold the team; everyone else gains or loses it through a group change,
    // after which the sync server works out access from the database.
    actions.push({
      model: MODELS.team,
      modelId: teamId,
      action: "U",
      syncGroups: teamGroup,
      data: { private: team.private, joinPolicy: team.joinPolicy },
    });
    const people = await tx
      .select({ id: schema.member.principalId })
      .from(schema.member)
      .where(eq(schema.member.workspaceId, workspaceId));
    for (const p of people) actions.push(groupChange(p.id, teamId));

    await audit(tx, ctx, workspaceId, "team.visibility_changed", {
      teamId,
      private: makePrivate,
    });
    await emit(tx, workspaceId, ctx.principalId, [
      { topic: "team.visibility_changed", payload: { teamId, private: makePrivate } },
    ]);
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedTeam(team);
  });
}
