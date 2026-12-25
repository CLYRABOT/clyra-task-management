/**
 * Pinned team resources (Batch 3 T14): links, issues and projects on a team's home page.
 * Pinning follows the team's settings permission, like labels and workflow.
 */
import { schema } from "@clyra/db";
import { newId, type PinTeamResourceInput, pinTeamResourceSchema } from "@clyra/domain";
import { and, eq, isNull, max } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedTeamResource } from "../shared/models.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

/** How many things one team may pin; the home page is a short list, not a bookmark manager. */
export const MAX_TEAM_RESOURCES = 50;

export async function pinTeamResource(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: PinTeamResourceInput,
) {
  const data = parse(pinTeamResourceSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      authorize(actor, "workflow.manage", { teamId });
      // Only the team's own issues and the projects it shares: everyone who sees the pin can
      // then see what it points at.
      if (data.kind === "issue") {
        const [issue] = await tx
          .select({ id: schema.issue.id })
          .from(schema.issue)
          .where(
            and(
              eq(schema.issue.id, data.targetId),
              eq(schema.issue.teamId, teamId),
              isNull(schema.issue.deletedAt),
            ),
          );
        if (!issue) throw new CommandError("validation", "Pin an issue of this team", "targetId");
      } else if (data.kind === "project") {
        const [link] = await tx
          .select({ id: schema.projectTeam.projectId })
          .from(schema.projectTeam)
          .innerJoin(schema.project, eq(schema.project.id, schema.projectTeam.projectId))
          .where(
            and(
              eq(schema.projectTeam.projectId, data.targetId),
              eq(schema.projectTeam.teamId, teamId),
              isNull(schema.project.deletedAt),
            ),
          );
        if (!link)
          throw new CommandError("validation", "Pin a project this team works on", "targetId");
      }
      const [last] = await tx
        .select({ n: max(schema.teamResource.sortOrder) })
        .from(schema.teamResource)
        .where(eq(schema.teamResource.teamId, teamId));
      const count = await tx.$count(schema.teamResource, eq(schema.teamResource.teamId, teamId));
      if (count >= MAX_TEAM_RESOURCES)
        throw new CommandError(
          "validation",
          `A team can pin up to ${MAX_TEAM_RESOURCES} resources`,
        );
      const [row] = await tx
        .insert(schema.teamResource)
        .values({
          id: newId(),
          workspaceId,
          teamId,
          kind: data.kind,
          url: data.kind === "link" ? data.url : null,
          title: data.kind === "link" ? data.title : null,
          targetId: data.kind === "link" ? null : data.targetId,
          sortOrder: (last?.n ?? -1) + 1,
          createdBy: ctx.principalId,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      const synced = toSyncedTeamResource(row);
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.teamResource,
            modelId: row.id,
            action: "I",
            syncGroups: [groups.team(teamId)],
            data: synced,
          },
        ],
        ctx.clientTxId ?? null,
      );
      return synced;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "That's already pinned");
    throw e;
  }
}

export async function unpinTeamResource(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  resourceId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "workflow.manage", { teamId });
    const [row] = await tx
      .delete(schema.teamResource)
      .where(
        and(
          eq(schema.teamResource.id, resourceId),
          eq(schema.teamResource.teamId, teamId),
          eq(schema.teamResource.workspaceId, workspaceId),
        ),
      )
      .returning({ id: schema.teamResource.id });
    if (!row) throw new CommandError("not_found", "Resource not found");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.teamResource,
          modelId: resourceId,
          action: "D",
          syncGroups: [groups.team(teamId)],
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
