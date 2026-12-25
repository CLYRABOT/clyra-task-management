/**
 * Document templates (DOC16). Workspace templates are for members (not guests); a team's are for
 * the people who can see the team, and its members may change them. Templates aren't synced: the
 * settings pages and the "Use template" pickers read them over REST.
 */
import { schema } from "@clyra/db";
import {
  type CreateDocumentTemplateInput,
  createDocumentTemplateSchema,
  type DocumentTemplate,
  type UpdateDocumentTemplateInput,
  updateDocumentTemplateSchema,
} from "@clyra/domain";
import { isEmptyDoc, type JSONContent, parseDocJSON } from "@clyra/richtext";
import { and, asc, eq } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { type Actor, can, loadActor } from "../shared/policy.ts";
import { parse } from "../shared/validate.ts";

type Row = typeof schema.documentTemplate.$inferSelect;
type Db = Tx | CommandContext["db"];

const toTemplate = (r: Row): DocumentTemplate => ({
  id: r.id,
  workspaceId: r.workspaceId,
  teamId: r.teamId,
  name: r.name,
  icon: r.icon,
  body: r.body as Record<string, unknown>,
  creatorId: r.creatorId,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

function canRead(actor: Actor, teamId: string | null): boolean {
  return teamId ? can(actor, "issue.read", { teamId }) : actor.role !== "guest";
}

function canWrite(actor: Actor, teamId: string | null): boolean {
  return teamId ? can(actor, "issue.write", { teamId }) : actor.role !== "guest";
}

/** The body as stored: valid against the editor schema. An empty template is allowed. */
function checkedBody(raw: Record<string, unknown>): JSONContent {
  try {
    return parseDocJSON(raw);
  } catch {
    throw new CommandError("validation", "This template can't be saved", "body");
  }
}

/** A template the actor can read, or `not_found`. */
export async function readableTemplate(db: Db, actor: Actor, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(schema.documentTemplate)
    .where(
      and(
        eq(schema.documentTemplate.id, id),
        eq(schema.documentTemplate.workspaceId, actor.workspaceId),
      ),
    );
  if (!row || !canRead(actor, row.teamId))
    throw new CommandError("not_found", "Template not found", "templateId");
  return row;
}

async function writableTemplate(db: Db, actor: Actor, id: string): Promise<Row> {
  const row = await readableTemplate(db, actor, id);
  if (!canWrite(actor, row.teamId))
    throw new CommandError("forbidden", "You can't change this template");
  return row;
}

/** Every template the actor can use: the workspace's, then each visible team's, by name. */
export async function listDocumentTemplates(
  ctx: CommandContext,
  workspaceId: string,
): Promise<DocumentTemplate[]> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const rows = await ctx.db
    .select()
    .from(schema.documentTemplate)
    .where(eq(schema.documentTemplate.workspaceId, workspaceId))
    .orderBy(asc(schema.documentTemplate.name));
  return rows.filter((r) => canRead(actor, r.teamId)).map(toTemplate);
}

export async function createDocumentTemplate(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateDocumentTemplateInput,
): Promise<DocumentTemplate> {
  const data = parse(createDocumentTemplateSchema, input);
  const body = checkedBody(data.body);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      if (data.teamId && !canRead(actor, data.teamId))
        throw new CommandError("not_found", "Team not found", "teamId");
      if (!canWrite(actor, data.teamId))
        throw new CommandError("forbidden", "You can't add templates here");
      const [row] = await tx
        .insert(schema.documentTemplate)
        .values({
          id: data.id,
          workspaceId,
          teamId: data.teamId,
          name: data.name,
          icon: data.icon ?? null,
          body,
          creatorId: ctx.principalId,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      return toTemplate(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "This template already exists");
    throw e;
  }
}

export async function updateDocumentTemplate(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
  input: UpdateDocumentTemplateInput,
): Promise<DocumentTemplate> {
  const data = parse(updateDocumentTemplateSchema, input);
  const body = data.body ? checkedBody(data.body) : undefined;
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await writableTemplate(tx, actor, id);
    const [row] = await tx
      .update(schema.documentTemplate)
      .set({
        ...(data.name !== undefined && { name: data.name }),
        ...(data.icon !== undefined && { icon: data.icon }),
        ...(body && { body }),
        updatedAt: new Date(),
      })
      .where(eq(schema.documentTemplate.id, id))
      .returning();
    if (!row) throw new CommandError("not_found", "Template not found");
    return toTemplate(row);
  });
}

export async function deleteDocumentTemplate(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await writableTemplate(tx, actor, id);
    await tx.delete(schema.documentTemplate).where(eq(schema.documentTemplate.id, id));
  });
}

/** Is there anything in the body worth copying? */
export const templateHasBody = (row: Row) => !isEmptyDoc(row.body as JSONContent);
