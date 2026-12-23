import { schema } from "@clyra/db";
import { type LabelInput, labelSchema } from "@clyra/domain";
import { and, eq, inArray } from "drizzle-orm";
import { isUniqueViolation } from "./access.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedLabel } from "./models.ts";
import { authorize, loadActor } from "./policy.ts";
import { appendSyncActions, groups } from "./sync.ts";
import { parse } from "./validate.ts";

const labelGroups = (workspaceId: string, teamId: string | null) =>
  teamId ? [groups.team(teamId)] : [groups.workspace(workspaceId)];

const nameTaken = (e: unknown) => {
  if (isUniqueViolation(e))
    throw new CommandError("conflict", "A label with this name exists", "name");
  throw e;
};

export async function createLabel(ctx: CommandContext, workspaceId: string, input: LabelInput) {
  const data = parse(labelSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      authorize(actor, "label.manage", { teamId: data.teamId });
      const [label] = await tx
        .insert(schema.label)
        .values({ ...data, color: data.color.toLowerCase(), workspaceId })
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

const labelPatchSchema = labelSchema.pick({ name: true, color: true }).partial();

export async function updateLabel(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
  input: { name?: string; color?: string },
) {
  const patch = parse(labelPatchSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx.principalId);
      const prev = await lockLabel(tx, workspaceId, labelId);
      authorize(actor, "label.manage", { teamId: prev.teamId });
      const set = { ...patch, ...(patch.color && { color: patch.color.toLowerCase() }) };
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
    const actor = await loadActor(tx, workspaceId, ctx.principalId);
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
    await tx.delete(schema.label).where(eq(schema.label.id, labelId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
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
