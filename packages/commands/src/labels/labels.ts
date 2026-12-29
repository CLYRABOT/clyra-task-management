import { schema } from "@clyra/db";
import {
  type LabelArchiveInput,
  type LabelInput,
  type LabelMergeInput,
  type LabelPatch,
  labelArchiveSchema,
  labelMergeSchema,
  labelPatchSchema,
  labelSchema,
  newId,
} from "@clyra/domain";
import { and, count, eq, inArray, isNotNull, isNull, max, notInArray } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedIssueLabel, toSyncedLabel } from "../shared/models.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

const labelGroups = (workspaceId: string, teamId: string | null) =>
  teamId ? [groups.team(teamId)] : [groups.workspace(workspaceId)];

/**
 * A label may join a group only if the group is a group, in the same scope (team or workspace),
 * not archived, and the label isn't a group itself: groups are one level deep.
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
    .select({
      isGroup: schema.label.isGroup,
      teamId: schema.label.teamId,
      archivedAt: schema.label.archivedAt,
    })
    .from(schema.label)
    .where(and(eq(schema.label.id, parentId), eq(schema.label.workspaceId, workspaceId)));
  if (!parent?.isGroup) throw new CommandError("validation", "Pick a label group", "parentId");
  if (parent.archivedAt)
    throw new CommandError("validation", "This group is archived: restore it first", "parentId");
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

/**
 * Archive or unarchive a label. An archived label stays on the issues that have it but is no
 * longer offered for new ones (setIssueLabels refuses it). A group takes its labels along both
 * ways, and unarchiving a label inside an archived group brings the group back too, so a visible
 * label never sits under a hidden group.
 */
export async function archiveLabel(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
  input: LabelArchiveInput,
) {
  const { archived } = parse(labelArchiveSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const label = await lockLabel(tx, workspaceId, labelId);
    authorize(actor, "label.manage", { teamId: label.teamId });
    const ids = new Set([label.id]);
    if (label.isGroup) {
      const children = await tx
        .select({ id: schema.label.id })
        .from(schema.label)
        .where(eq(schema.label.parentId, label.id));
      for (const c of children) ids.add(c.id);
    } else if (!archived && label.parentId) ids.add(label.parentId);
    const changed = await tx
      .update(schema.label)
      .set({ archivedAt: archived ? new Date() : null })
      .where(
        and(
          inArray(schema.label.id, [...ids]),
          archived ? isNull(schema.label.archivedAt) : isNotNull(schema.label.archivedAt),
        ),
      )
      .returning({
        id: schema.label.id,
        teamId: schema.label.teamId,
        archivedAt: schema.label.archivedAt,
      });
    if (changed.length === 0) return;
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      changed.map((c) => ({
        model: MODELS.label,
        modelId: c.id,
        action: "U" as const,
        syncGroups: labelGroups(workspaceId, c.teamId),
        data: { archivedAt: c.archivedAt?.toISOString() ?? null },
      })),
      ctx.clientTxId ?? null,
    );
  });
}

/**
 * Merge labels into one: every issue with a source label gets the target instead (once), then the
 * sources are deleted. Team labels merge into a label of the same team or a workspace label, never
 * into another team's, so no issue ends up with a label its team can't use. Refused when an issue
 * would end up with two labels of the target's group.
 */
export async function mergeLabels(
  ctx: CommandContext,
  workspaceId: string,
  targetId: string,
  input: LabelMergeInput,
) {
  const { sourceIds: raw } = parse(labelMergeSchema, input);
  const sourceIds = [...new Set(raw)].filter((id) => id !== targetId);
  if (sourceIds.length === 0)
    throw new CommandError("validation", "Pick at least one other label to merge", "sourceIds");
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const rows = await tx
      .select()
      .from(schema.label)
      .where(
        and(
          eq(schema.label.workspaceId, workspaceId),
          inArray(schema.label.id, [targetId, ...sourceIds]),
        ),
      )
      .for("update");
    const target = rows.find((r) => r.id === targetId);
    const sources = rows.filter((r) => r.id !== targetId);
    if (!target || sources.length !== sourceIds.length)
      throw new CommandError("not_found", "Label not found");
    authorize(actor, "label.manage", { teamId: target.teamId });
    for (const src of sources) authorize(actor, "label.manage", { teamId: src.teamId });
    if (target.isGroup || sources.some((x) => x.isGroup))
      throw new CommandError("validation", "Label groups can't be merged", "sourceIds");
    if (target.archivedAt)
      throw new CommandError("validation", `Unarchive "${target.name}" before merging into it`);
    if (target.teamId && sources.some((x) => x.teamId !== target.teamId))
      throw new CommandError(
        "validation",
        "Merge into a workspace label or a label of the same team",
        "sourceIds",
      );

    const links = await tx
      .select({
        id: schema.issueLabel.id,
        issueId: schema.issueLabel.issueId,
        teamId: schema.issue.teamId,
      })
      .from(schema.issueLabel)
      .innerJoin(schema.issue, eq(schema.issue.id, schema.issueLabel.issueId))
      .where(inArray(schema.issueLabel.labelId, sourceIds));
    const issueIds = [...new Set(links.map((l) => l.issueId))];

    if (target.parentId && issueIds.length) {
      const [clash] = await tx
        .select({ id: schema.issueLabel.id })
        .from(schema.issueLabel)
        .innerJoin(schema.label, eq(schema.label.id, schema.issueLabel.labelId))
        .where(
          and(
            inArray(schema.issueLabel.issueId, issueIds),
            eq(schema.label.parentId, target.parentId),
            notInArray(schema.label.id, [targetId, ...sourceIds]),
          ),
        )
        .limit(1);
      if (clash)
        throw new CommandError(
          "conflict",
          `Some issues already have another label from "${target.name}"'s group`,
        );
    }

    const hasTarget = new Set(
      issueIds.length
        ? (
            await tx
              .select({ issueId: schema.issueLabel.issueId })
              .from(schema.issueLabel)
              .where(
                and(
                  eq(schema.issueLabel.labelId, targetId),
                  inArray(schema.issueLabel.issueId, issueIds),
                ),
              )
          ).map((r) => r.issueId)
        : [],
    );
    const teamOf = new Map(links.map((l) => [l.issueId, l.teamId]));
    const added = issueIds
      .filter((id) => !hasTarget.has(id))
      .map((issueId) => ({ id: newId(), workspaceId, issueId, labelId: targetId }));

    if (links.length)
      await tx.delete(schema.issueLabel).where(
        inArray(
          schema.issueLabel.id,
          links.map((l) => l.id),
        ),
      );
    if (added.length) await tx.insert(schema.issueLabel).values(added);
    await tx.delete(schema.label).where(inArray(schema.label.id, sourceIds));

    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...links.map((l) => ({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "D" as const,
          syncGroups: [groups.team(l.teamId)],
        })),
        ...added.map((l) => ({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "I" as const,
          syncGroups: [groups.team(teamOf.get(l.issueId) ?? "")],
          data: toSyncedIssueLabel(l),
        })),
        ...sources.map((src) => ({
          model: MODELS.label,
          modelId: src.id,
          action: "D" as const,
          syncGroups: labelGroups(workspaceId, src.teamId),
        })),
      ],
      ctx.clientTxId ?? null,
    );
    return { merged: sources.length, issuesRelabelled: issueIds.length };
  });
}

/**
 * Turn a label into a label group. A group is never applied to issues, so a label that is on
 * issues can't be converted: merge it into another label (or take it off) first. Labels inside a
 * group can't become groups, since groups are one level deep.
 */
export async function convertLabelToGroup(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const label = await lockLabel(tx, workspaceId, labelId);
    authorize(actor, "label.manage", { teamId: label.teamId });
    if (label.isGroup) return toSyncedLabel(label);
    if (label.parentId)
      throw new CommandError("validation", "Move the label out of its group first");
    if (label.archivedAt) throw new CommandError("validation", "Unarchive the label first");
    const [used] = await tx
      .select({ n: count() })
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.labelId, labelId));
    const n = used?.n ?? 0;
    if (n > 0)
      throw new CommandError(
        "conflict",
        `"${label.name}" is on ${n} issue${n === 1 ? "" : "s"}. Merge it into another label first, or remove it from them.`,
      );
    const [updated] = await tx
      .update(schema.label)
      .set({ isGroup: true })
      .where(eq(schema.label.id, labelId))
      .returning();
    if (!updated) throw new Error("update failed");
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
          data: { isGroup: true },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedLabel(updated);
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
