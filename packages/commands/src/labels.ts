import { schema } from "@clyra/db";
import { type LabelInput, type LabelPatch, labelPatchSchema, labelSchema } from "@clyra/domain";
import { and, count, eq, inArray, isNull, max } from "drizzle-orm";
import { isUniqueViolation } from "./access.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedLabel } from "./models.ts";
import { authorize, loadActor } from "./policy.ts";
import { appendSyncActions, groups } from "./sync.ts";
import { parse } from "./validate.ts";

const labelGroups = (workspaceId: string, teamId: string | null) =>
  teamId ? [groups.team(teamId)] : [groups.workspace(workspaceId)];

/**
 * A label may join a group only if the group is a group, in the same scope (team or workspace),
 * and the label isn't a group itself: groups are one level deep.
 */
async function checkParent(
  tx: Tx,
  workspaceId: string,
  label: { id?: string; teamId: string | null; isGroup: boolean },
  parentId: string | null | undefined,
) {
  if (!parentId) return;
  if (label.isGroup)
    throw new CommandError("validation", "A label group can't go inside another group", "parentId");
  if (parentId === label.id)
    throw new CommandError("validation", "A label can't be its own group", "parentId");
  const [parent] = await tx
    .select({ isGroup: schema.label.isGroup, teamId: schema.label.teamId })
    .from(schema.label)
    .where(and(eq(schema.label.id, parentId), eq(schema.label.workspaceId, workspaceId)));
  if (!parent?.isGroup) throw new CommandError("validation", "Pick a label group", "parentId");
  if (parent.teamId !== label.teamId)
    throw new CommandError(
      "validation",
      "The group must belong to the same team as the label",
      "parentId",
    );
}

const nameTaken = (e: unknown) => {
  if (isUniqueViolation(e))
    throw new CommandError("conflict", "A label with this name exists", "name");
  throw e;
};

export async function createLabel(ctx: CommandContext, workspaceId: string, input: LabelInput) {
  const data = parse(labelSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      authorize(actor, "label.manage", { teamId: data.teamId });
      const isGroup = data.isGroup ?? false;
      await checkParent(tx, workspaceId, { teamId: data.teamId, isGroup }, data.parentId);
      const [label] = await tx
        .insert(schema.label)
        .values({
          id: data.id,
          teamId: data.teamId,
          name: data.name,
          color: data.color.toLowerCase(),
          description: data.description || null,
          parentId: data.parentId ?? null,
          isGroup,
          workspaceId,
        })
        .returning();
      if (!label) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.label,
            modelId: label.id,
            action: "I",
            syncGroups: labelGroups(workspaceId, label.teamId),
            data: toSyncedLabel(label),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedLabel(label);
    })
    .catch(nameTaken);
}

async function lockLabel(tx: Tx, workspaceId: string, labelId: string) {
  const [label] = await tx
    .select()
    .from(schema.label)
    .where(and(eq(schema.label.id, labelId), eq(schema.label.workspaceId, workspaceId)))
    .for("update");
  if (!label) throw new CommandError("not_found", "Label not found");
  return label;
}

export async function updateLabel(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
  input: LabelPatch,
) {
  const patch = parse(labelPatchSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      const prev = await lockLabel(tx, workspaceId, labelId);
      authorize(actor, "label.manage", { teamId: prev.teamId });
      if (patch.parentId !== undefined) await checkParent(tx, workspaceId, prev, patch.parentId);
      const set = {
        ...patch,
        ...(patch.color && { color: patch.color.toLowerCase() }),
        ...(patch.description !== undefined && { description: patch.description || null }),
      };
      if (Object.keys(set).length === 0) return toSyncedLabel(prev);
      const [label] = await tx
        .update(schema.label)
        .set(set)
        .where(eq(schema.label.id, labelId))
        .returning();
      if (!label) throw new Error("update failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.label,
            modelId: labelId,
            action: "U",
            syncGroups: labelGroups(workspaceId, label.teamId),
            data: set,
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedLabel(label);
    })
    .catch(nameTaken);
}

/** Deleting a label removes it from every issue (issue_label rows cascade). */
export async function deleteLabel(ctx: CommandContext, workspaceId: string, labelId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const prev = await lockLabel(tx, workspaceId, labelId);
    authorize(actor, "label.manage", { teamId: prev.teamId });
    const links = await tx
      .delete(schema.issueLabel)
      .where(eq(schema.issueLabel.labelId, labelId))
      .returning({ id: schema.issueLabel.id, issueId: schema.issueLabel.issueId });
    const teamOf = new Map(
      links.length
        ? (
            await tx
              .select({ id: schema.issue.id, teamId: schema.issue.teamId })
              .from(schema.issue)
              .where(
                inArray(
                  schema.issue.id,
                  links.map((l) => l.issueId),
                ),
              )
          ).map((i) => [i.id, i.teamId])
        : [],
    );
    // Deleting a group leaves its labels in place, ungrouped (the FK sets parent_id to null).
    const children = prev.isGroup
      ? await tx
          .select({ id: schema.label.id, teamId: schema.label.teamId })
          .from(schema.label)
          .where(eq(schema.label.parentId, labelId))
      : [];
    await tx.delete(schema.label).where(eq(schema.label.id, labelId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...children.map((c) => ({
          model: MODELS.label,
          modelId: c.id,
          action: "U" as const,
          syncGroups: labelGroups(workspaceId, c.teamId),
          data: { parentId: null },
        })),
        ...links.map((l) => ({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "D" as const,
          syncGroups: [groups.team(teamOf.get(l.issueId) ?? "")],
        })),
        {
          model: MODELS.label,
          modelId: labelId,
          action: "D",
          syncGroups: labelGroups(workspaceId, prev.teamId),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export type LabelUsage = { labelId: string; count: number; lastAppliedAt: string | null };

/**
 * How much each label is used, for the labels pages: issues (only in teams the viewer can see,
 * not deleted) per issue label, live projects per project label, and when each was last applied.
 * Counted in SQL so the client never scans issues for it.
 */
export async function labelUsage(
  ctx: CommandContext,
  workspaceId: string,
): Promise<{ issueLabels: LabelUsage[]; projectLabels: LabelUsage[] }> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const teamIds = [...actor.teamIds];
  const issueRows = teamIds.length
    ? await ctx.db
        .select({
          labelId: schema.issueLabel.labelId,
          count: count(),
          last: max(schema.issueLabel.createdAt),
        })
        .from(schema.issueLabel)
        .innerJoin(schema.issue, eq(schema.issue.id, schema.issueLabel.issueId))
        .where(
          and(
            eq(schema.issueLabel.workspaceId, workspaceId),
            inArray(schema.issue.teamId, teamIds),
            isNull(schema.issue.deletedAt),
          ),
        )
        .groupBy(schema.issueLabel.labelId)
    : [];
  // Only projects shared with a team the viewer can see, so private work isn't counted.
  const visibleProjects = ctx.db
    .select({ id: schema.projectTeam.projectId })
    .from(schema.projectTeam)
    .where(inArray(schema.projectTeam.teamId, teamIds));
  const projectRows = !teamIds.length
    ? []
    : await ctx.db
        .select({
          labelId: schema.projectLabelLink.labelId,
          count: count(),
          last: max(schema.projectLabelLink.createdAt),
        })
        .from(schema.projectLabelLink)
        .innerJoin(schema.project, eq(schema.project.id, schema.projectLabelLink.projectId))
        .where(
          and(
            eq(schema.projectLabelLink.workspaceId, workspaceId),
            isNull(schema.project.deletedAt),
            inArray(schema.projectLabelLink.projectId, visibleProjects),
          ),
        )
        .groupBy(schema.projectLabelLink.labelId);
  const view = (r: { labelId: string; count: number; last: Date | null }): LabelUsage => ({
    labelId: r.labelId,
    count: r.count,
    lastAppliedAt: r.last ? new Date(r.last).toISOString() : null,
  });
  return { issueLabels: issueRows.map(view), projectLabels: projectRows.map(view) };
}
