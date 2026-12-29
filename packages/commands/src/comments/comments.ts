import { schema } from "@clyra/db";
import {
  type CommentCreateInput,
  type CommentReactionInput,
  type CommentResolveInput,
  type CommentUpdateInput,
  commentCreateSchema,
  commentReactionSchema,
  commentResolveSchema,
  commentUpdateSchema,
} from "@clyra/domain";
import {
  isEmptyDoc,
  type JSONContent,
  jsonToMarkdown,
  mentionedUserIds,
  parseDocJSON,
} from "@clyra/richtext";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { documentAccessOf, documentGroups, requireDocument } from "../document-access/index.ts";
import { isUniqueViolation } from "../shared/access.ts";
import { autoSubscribe } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedComment, toSyncedCommentReaction } from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { type Actor, can, loadActor, refuseArchived, refuseRetired } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

/** More mentions than this in one comment are kept in the text but notify nobody. */
const MAX_NOTIFIED_MENTIONS = 50;

/** The body as stored: checked against the editor schema, with its markdown copy. */
function checkedBody(raw: Record<string, unknown>): { body: JSONContent; markdown: string } {
  let body: JSONContent;
  try {
    body = parseDocJSON(raw);
  } catch {
    throw new CommandError("validation", "This comment can't be saved", "body");
  }
  if (isEmptyDoc(body)) throw new CommandError("validation", "Write something first", "body");
  return { body, markdown: jsonToMarkdown(body) };
}

/**
 * What a comment hangs on (DOC17): an issue or a document. It says where its sync actions go and
 * who may read it, so the commands below don't care which it is.
 */
type Scope = {
  issueId: string | null;
  documentId: string | null;
  teamId: string | null;
  groups: string[];
  canRead: (userId: string) => Promise<boolean>;
};

async function issueScope(tx: Tx, actor: Actor, workspaceId: string, issueId: string) {
  const issue = await visibleIssue(tx, actor, workspaceId, issueId);
  return {
    issueId: issue.id,
    documentId: null,
    teamId: issue.teamId,
    groups: [groups.team(issue.teamId)],
    canRead: async (userId: string) =>
      can(await loadActor(tx, workspaceId, userId), "issue.read", { teamId: issue.teamId }),
  } satisfies Scope;
}

/** Anyone who can open a document may comment on it; deleted documents take no comments. */
async function documentScope(
  tx: Tx,
  actor: Actor,
  workspaceId: string,
  documentId: string,
): Promise<Scope> {
  const { root } = await requireDocument(tx, actor, documentId, "view");
  return {
    issueId: null,
    documentId,
    teamId: null,
    groups: await documentGroups(tx, root),
    canRead: async (userId: string) =>
      (await documentAccessOf(tx, await loadActor(tx, workspaceId, userId), root)) !== "none",
  };
}

/**
 * The visible issue, locked against a concurrent team move so sync actions go to the team that
 * has it. Invisible and missing issues look the same.
 */
async function visibleIssue(tx: Tx, actor: Actor, workspaceId: string, issueId: string) {
  const [issue] = await tx
    .select({
      id: schema.issue.id,
      teamId: schema.issue.teamId,
      archivedAt: schema.issue.archivedAt,
    })
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.id, issueId),
        eq(schema.issue.workspaceId, workspaceId),
        isNull(schema.issue.deletedAt),
      ),
    )
    .for("share");
  if (!issue || !can(actor, "issue.read", { teamId: issue.teamId }))
    throw new CommandError("not_found", "Issue not found");
  refuseRetired(actor, issue.teamId);
  refuseArchived(issue);
  return issue;
}

/** The comment and its scope, if the actor can see what it's on. */
async function visibleComment(
  tx: Tx,
  actor: Actor,
  workspaceId: string,
  commentId: string,
): Promise<{ comment: typeof schema.comment.$inferSelect; scope: Scope }> {
  const [onDocument] = await tx
    .select()
    .from(schema.comment)
    .where(and(eq(schema.comment.id, commentId), eq(schema.comment.workspaceId, workspaceId)));
  if (onDocument?.documentId) {
    try {
      return {
        comment: onDocument,
        scope: await documentScope(tx, actor, workspaceId, onDocument.documentId),
      };
    } catch {
      throw new CommandError("not_found", "Comment not found");
    }
  }
  const [row] = await tx
    .select({
      comment: schema.comment,
      teamId: schema.issue.teamId,
      archivedAt: schema.issue.archivedAt,
    })
    .from(schema.comment)
    .innerJoin(schema.issue, eq(schema.issue.id, schema.comment.issueId))
    .where(
      and(
        eq(schema.comment.id, commentId),
        eq(schema.comment.workspaceId, workspaceId),
        isNull(schema.issue.deletedAt),
      ),
    )
    .for("share", { of: schema.issue });
  if (!row || !can(actor, "issue.read", { teamId: row.teamId }))
    throw new CommandError("not_found", "Comment not found");
  refuseRetired(actor, row.teamId);
  refuseArchived(row);
  const teamId = row.teamId;
  return {
    comment: row.comment,
    scope: {
      issueId: row.comment.issueId,
      documentId: null,
      teamId,
      groups: [groups.team(teamId)],
      canRead: async (userId) =>
        can(await loadActor(tx, workspaceId, userId), "issue.read", { teamId }),
    },
  };
}

/** Mentioned people who can read what the comment is on, minus the author. */
async function notifiableIn(scope: Scope, authorId: string, userIds: string[]) {
  const out: string[] = [];
  for (const id of userIds.slice(0, MAX_NOTIFIED_MENTIONS)) {
    if (id === authorId) continue;
    try {
      if (await scope.canRead(id)) out.push(id);
    } catch {
      // Not a member (any more): the mention stays in the text, nobody is notified.
    }
  }
  return out;
}

/** Mentioned members who can see the issue, minus the author: the people to notify. */
export async function notifiable(
  tx: Tx,
  workspaceId: string,
  authorId: string,
  teamId: string,
  userIds: string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const id of userIds.slice(0, MAX_NOTIFIED_MENTIONS)) {
    if (id === authorId) continue;
    try {
      const actor = await loadActor(tx, workspaceId, id);
      if (can(actor, "issue.read", { teamId })) out.push(id);
    } catch {
      // Not a member (any more): the mention stays in the text, nobody is notified.
    }
  }
  return out;
}

/**
 * Comment on an issue or a document, or reply in a thread. Anyone who can see it may comment; an
 * inline document thread keeps the text it was made on (`anchorText`).
 */
export async function createComment(
  ctx: CommandContext,
  workspaceId: string,
  input: CommentCreateInput,
) {
  const data = parse(commentCreateSchema, input);
  const { body, markdown } = checkedBody(data.body);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const scope = data.documentId
      ? await documentScope(tx, actor, workspaceId, data.documentId)
      : await issueScope(tx, actor, workspaceId, data.issueId ?? "");
    let parentId: string | null = null;
    if (data.parentId) {
      const [parent] = await tx
        .select({ id: schema.comment.id, parentId: schema.comment.parentId })
        .from(schema.comment)
        .where(
          and(
            eq(schema.comment.id, data.parentId),
            scope.documentId
              ? eq(schema.comment.documentId, scope.documentId)
              : eq(schema.comment.issueId, scope.issueId ?? ""),
          ),
        );
      if (!parent) throw new CommandError("not_found", "Comment not found", "parentId");
      // Threads are one level deep: replying to a reply joins the same thread.
      parentId = parent.parentId ?? parent.id;
    }
    // A reply to a resolved thread reopens it: the conversation isn't over after all.
    const reopened = parentId ? await setResolved(tx, parentId, null, new Date()) : null;
    const [row] = await tx
      .insert(schema.comment)
      .values({
        id: data.id,
        workspaceId,
        issueId: scope.issueId,
        documentId: scope.documentId,
        // Replies live in their thread; only a thread's first comment has an anchor.
        anchorText: parentId ? null : (data.anchorText ?? null),
        parentId,
        userId: ctx.principalId,
        body,
        bodyMarkdown: markdown,
      })
      .returning();
    if (!row) throw new Error("insert failed");
    // Taking part follows the issue. Mentions only bring people into the thread (the inbox
    // handles that), like Linear: a mention in a comment doesn't subscribe to the whole issue.
    const subscribed = await autoSubscribe(
      tx,
      workspaceId,
      scope.documentId
        ? { kind: "document", documentId: scope.documentId }
        : { kind: "issue", issueId: scope.issueId ?? "" },
      [{ userId: ctx.principalId, reason: "commenter" }],
    );
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.comment,
          modelId: row.id,
          action: "I",
          syncGroups: scope.groups,
          data: toSyncedComment(row),
        },
        ...(reopened ? [resolveAction(reopened, scope.groups)] : []),
        ...subscribed,
      ],
      ctx.clientTxId ?? null,
    );
    await emit(tx, workspaceId, ctx.principalId, [
      {
        topic: "comment.created",
        payload: {
          commentId: row.id,
          issueId: scope.issueId,
          documentId: scope.documentId,
          teamId: scope.teamId,
          parentId,
          mentionedUserIds: await notifiableIn(scope, ctx.principalId, mentionedUserIds(body)),
        },
      },
    ]);
    return toSyncedComment(row);
  });
}

/** Change the text of your own comment. */
export async function updateComment(
  ctx: CommandContext,
  workspaceId: string,
  commentId: string,
  input: CommentUpdateInput,
) {
  const data = parse(commentUpdateSchema, input);
  const { body, markdown } = checkedBody(data.body);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { comment, scope } = await visibleComment(tx, actor, workspaceId, commentId);
    if (comment.userId !== ctx.principalId)
      throw new CommandError("forbidden", "Only the author can edit a comment");
    const now = new Date();
    const [row] = await tx
      .update(schema.comment)
      .set({ body, bodyMarkdown: markdown, editedAt: now, updatedAt: now })
      .where(eq(schema.comment.id, commentId))
      .returning();
    if (!row) throw new Error("update failed");
    const synced = toSyncedComment(row);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.comment,
          modelId: commentId,
          action: "U",
          syncGroups: scope.groups,
          data: { body: synced.body, editedAt: synced.editedAt, updatedAt: synced.updatedAt },
        },
      ],
      ctx.clientTxId ?? null,
    );
    // Only people mentioned by this edit hear about it, not everyone mentioned before.
    const before = new Set(mentionedUserIds(comment.body as JSONContent));
    const added = mentionedUserIds(body).filter((id) => !before.has(id));
    if (added.length)
      await emit(tx, workspaceId, ctx.principalId, [
        {
          topic: "comment.updated",
          payload: {
            commentId,
            issueId: scope.issueId,
            documentId: scope.documentId,
            teamId: scope.teamId,
            mentionedUserIds: await notifiableIn(scope, ctx.principalId, added),
          },
        },
      ]);
    return synced;
  });
}

/**
 * Sets or clears a thread's resolved state (row-locked, so a racing reply and resolve end in
 * commit order). Returns the updated row, or null when nothing changed.
 */
async function setResolved(tx: Tx, rootId: string, by: string | null, now: Date) {
  const [root] = await tx
    .select({ resolvedAt: schema.comment.resolvedAt })
    .from(schema.comment)
    .where(eq(schema.comment.id, rootId))
    .for("update");
  if (!root || Boolean(root.resolvedAt) === Boolean(by)) return null;
  const [row] = await tx
    .update(schema.comment)
    .set({ resolvedAt: by ? now : null, resolvedById: by })
    .where(eq(schema.comment.id, rootId))
    .returning();
  return row ?? null;
}

function resolveAction(row: typeof schema.comment.$inferSelect, syncGroups: string[]) {
  const synced = toSyncedComment(row);
  return {
    model: MODELS.comment,
    modelId: row.id,
    action: "U" as const,
    syncGroups,
    data: { resolvedAt: synced.resolvedAt, resolvedById: synced.resolvedById },
  };
}

/**
 * Resolve or reopen a thread. Anyone who can comment on the issue may, on any thread; a reply
 * id resolves the thread it belongs to.
 */
export async function resolveCommentThread(
  ctx: CommandContext,
  workspaceId: string,
  commentId: string,
  input: CommentResolveInput,
) {
  const data = parse(commentResolveSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { comment, scope } = await visibleComment(tx, actor, workspaceId, commentId);
    const rootId = comment.parentId ?? comment.id;
    const row = await setResolved(tx, rootId, data.resolved ? ctx.principalId : null, new Date());
    if (row)
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [resolveAction(row, scope.groups)],
        ctx.clientTxId ?? null,
      );
    const [current] = await tx.select().from(schema.comment).where(eq(schema.comment.id, rootId));
    if (!current) throw new CommandError("not_found", "Comment not found");
    return toSyncedComment(current);
  });
}

/**
 * Delete a comment: its author or a workspace admin. Deleting a thread's first comment deletes
 * the whole thread.
 */
export async function deleteComment(ctx: CommandContext, workspaceId: string, commentId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { comment, scope } = await visibleComment(tx, actor, workspaceId, commentId);
    const admin = actor.role === "owner" || actor.role === "admin";
    if (comment.userId !== ctx.principalId && !admin)
      throw new CommandError("forbidden", "Only the author or an admin can delete a comment");
    const removed = await tx
      .select({ id: schema.comment.id })
      .from(schema.comment)
      .where(or(eq(schema.comment.id, commentId), eq(schema.comment.parentId, commentId)));
    const ids = removed.map((r) => r.id);
    const reactions = await tx
      .select({ id: schema.commentReaction.id })
      .from(schema.commentReaction)
      .where(inArray(schema.commentReaction.commentId, ids));
    // The foreign keys cascade to replies and reactions.
    await tx.delete(schema.comment).where(eq(schema.comment.id, commentId));
    const group = scope.groups;
    const actions: PendingAction[] = [
      ...reactions.map((r) => ({
        model: MODELS.commentReaction,
        modelId: r.id,
        action: "D" as const,
        syncGroups: group,
      })),
      ...ids.map((id) => ({
        model: MODELS.comment,
        modelId: id,
        action: "D" as const,
        syncGroups: group,
      })),
    ];
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
  });
}

/** React to a comment. Anyone who can see the issue may react. */
export async function createCommentReaction(
  ctx: CommandContext,
  workspaceId: string,
  input: CommentReactionInput,
) {
  const data = parse(commentReactionSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      const { comment, scope } = await visibleComment(tx, actor, workspaceId, data.commentId);
      const [row] = await tx
        .insert(schema.commentReaction)
        .values({
          ...data,
          workspaceId,
          issueId: comment.issueId,
          documentId: comment.documentId,
          userId: ctx.principalId,
        })
        .returning();
      if (!row) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.commentReaction,
            modelId: row.id,
            action: "I",
            syncGroups: scope.groups,
            data: toSyncedCommentReaction(row),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedCommentReaction(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "You already reacted with this");
    throw e;
  }
}

/** Remove one of your own comment reactions. */
export async function deleteCommentReaction(
  ctx: CommandContext,
  workspaceId: string,
  reactionId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const [reaction] = await tx
      .select()
      .from(schema.commentReaction)
      .where(
        and(
          eq(schema.commentReaction.id, reactionId),
          eq(schema.commentReaction.workspaceId, workspaceId),
        ),
      );
    // Someone else's reaction looks the same as a missing one.
    if (!reaction || reaction.userId !== ctx.principalId)
      throw new CommandError("not_found", "Reaction not found");
    const { scope } = await visibleComment(tx, actor, workspaceId, reaction.commentId);
    await tx.delete(schema.commentReaction).where(eq(schema.commentReaction.id, reactionId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.commentReaction,
          modelId: reactionId,
          action: "D",
          syncGroups: scope.groups,
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
