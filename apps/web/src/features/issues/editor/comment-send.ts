import type { JSONContent } from "@clyra/richtext";

/** What sending needs from a comment box. */
export type CommentBoxControls = {
  isEmpty: () => boolean;
  clear: () => void;
  setContent: (body: JSONContent) => void;
};

/**
 * Sends a new comment the way Linear does: the box clears at once and the comment shows
 * optimistically. If the server refuses it, the text goes back into the box, unless something
 * new has been typed there meanwhile, so the words are never lost. Resolves with the refusal,
 * or null once the comment is accepted.
 */
export async function sendComment(
  body: JSONContent,
  box: CommentBoxControls,
  send: (body: JSONContent) => Promise<void> | void,
): Promise<{ error: unknown; restored: boolean } | null> {
  box.clear();
  try {
    await send(body);
    return null;
  } catch (error) {
    const restored = box.isEmpty();
    if (restored) box.setContent(body);
    return { error, restored };
  }
}
