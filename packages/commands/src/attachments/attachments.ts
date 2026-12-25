import { type Database, schema } from "@clyra/db";
import { type AttachmentInput, attachmentInputSchema } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Who } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { authorize, can, loadActor } from "../shared/policy.ts";
import { parse } from "../shared/validate.ts";

/**
 * Record an uploaded file for an issue. `store` writes the bytes under `input.id`; it runs only
 * after the permission check, so a rejected upload never reaches the disk. If the insert then
 * fails the caller removes the file. Attachments are not a synced model: the rich text that
 * shows them syncs through the collab service.
 */
export async function createAttachment(
  ctx: CommandContext,
  input: AttachmentInput,
  store: (id: string) => Promise<void>,
) {
  const data = parse(attachmentInputSchema, input);
  return ctx.db.transaction(async (tx) => {
    const [issue] = await tx
      .select({ workspaceId: schema.issue.workspaceId, teamId: schema.issue.teamId })
      .from(schema.issue)
      .where(and(eq(schema.issue.id, data.issueId), isNull(schema.issue.deletedAt)));
    if (!issue) throw new CommandError("not_found", "Issue not found");
    const actor = await loadActor(tx, issue.workspaceId, ctx);
    authorize(actor, "issue.write", { teamId: issue.teamId });
    await store(data.id);
    const [row] = await tx
      .insert(schema.attachment)
      .values({ ...data, workspaceId: issue.workspaceId, uploaderId: ctx.principalId })
      .returning();
    if (!row) throw new Error("insert failed");
    return row;
  });
}

/** The attachment, if `principalId` can see the issue it belongs to. */
export async function readableAttachment(db: Database, principalId: Who, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db
    .select({ attachment: schema.attachment, teamId: schema.issue.teamId })
    .from(schema.attachment)
    .innerJoin(schema.issue, eq(schema.issue.id, schema.attachment.issueId))
    // Deleting an issue also takes its files offline.
    .where(and(eq(schema.attachment.id, id), isNull(schema.issue.deletedAt)));
  if (!row) return null;
  try {
    const actor = await loadActor(db, row.attachment.workspaceId, principalId);
    return can(actor, "issue.read", { teamId: row.teamId }) ? row.attachment : null;
  } catch {
    return null;
  }
}
