import { z } from "zod";
import { emojiSchema } from "../issue/index.ts";
import { docBodySchema } from "../shared/doc.ts";

/**
 * A comment as clients hold it, on an issue or a document (exactly one is set). `body` is a Tiptap
 * JSON document.
 */
export type SyncedComment = {
  id: string;
  workspaceId: string;
  issueId: string | null;
  documentId: string | null;
  /** An inline thread's first comment: the text it was made on (DOC17). */
  anchorText: string | null;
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
  issueId: string | null;
  documentId: string | null;
  commentId: string;
  userId: string;
  emoji: string;
  createdAt: string;
};

export { docBodySchema } from "../shared/doc.ts";

export const commentCreateSchema = z
  .object({
    id: z.uuid(),
    issueId: z.uuid().nullish(),
    documentId: z.uuid().nullish(),
    parentId: z.uuid().nullish(),
    /** The selected text an inline document thread starts on. */
    anchorText: z.string().trim().max(500).nullish(),
    body: docBodySchema,
  })
  .refine((c) => Boolean(c.issueId) !== Boolean(c.documentId), {
    message: "A comment goes on an issue or a document",
    path: ["issueId"],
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
