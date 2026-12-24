import { z } from "zod";
import { emojiSchema } from "./issue.ts";

/** A comment as clients hold it. `body` is a Tiptap JSON document. */
export type SyncedComment = {
  id: string;
  workspaceId: string;
  issueId: string;
  /** The thread's first comment, or null for a comment that starts a thread. */
  parentId: string | null;
  userId: string;
  body: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  /** On a thread's first comment: when and by whom the thread was resolved. */
  resolvedAt: string | null;
  resolvedById: string | null;
};

export type SyncedCommentReaction = {
  id: string;
  workspaceId: string;
  issueId: string;
  commentId: string;
  userId: string;
  emoji: string;
  createdAt: string;
};

/** A rich text document. Its content is checked against the editor schema on the server. */
export const docBodySchema = z
  .object({ type: z.literal("doc") })
  .catchall(z.unknown())
  .transform((v) => v as Record<string, unknown>);

export const commentCreateSchema = z.object({
  id: z.uuid(),
  issueId: z.uuid(),
  parentId: z.uuid().nullish(),
  body: docBodySchema,
});
export type CommentCreateInput = z.input<typeof commentCreateSchema>;

export const commentUpdateSchema = z.object({ body: docBodySchema });
export type CommentUpdateInput = z.input<typeof commentUpdateSchema>;

export const commentResolveSchema = z.object({ resolved: z.boolean() });
export type CommentResolveInput = z.input<typeof commentResolveSchema>;

export const commentReactionSchema = z.object({
  id: z.uuid(),
  commentId: z.uuid(),
  emoji: emojiSchema,
});
export type CommentReactionInput = z.infer<typeof commentReactionSchema>;
