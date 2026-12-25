/**
 * Author ranges for "Show author names" (DOC19): which positions of the editor document were
 * typed by whom. Each Yjs text item carries the client id that inserted it; the document's
 * `users` map (Y.PermanentUserData layout, filled by the collab server) maps client ids to users.
 *
 * The Yjs fragment and the ProseMirror document have the same shape (y-prosemirror converts one
 * to the other node for node), so both are walked side by side: an element is a node whose size
 * ProseMirror knows, and a text item covers as many positions as it has characters. If the two
 * ever disagree (mid-update), nothing is returned and the caller tries again on the next change.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import type * as Y from "yjs";

export type AuthorRange = { from: number; to: number; userId: string };

type YChild = Y.XmlElement | Y.XmlText;

const isElement = (c: YChild): c is Y.XmlElement =>
  typeof (c as Y.XmlElement).nodeName === "string";

/** A `(clientId) => userId` lookup over the document's `users` map. */
export function clientAuthors(doc: Y.Doc): (client: number) => string | null {
  const byClient = new Map<number, string>();
  for (const [userId, user] of doc.getMap<Y.Map<unknown>>("users").entries()) {
    const ids = user.get("ids") as Y.Array<number> | undefined;
    for (const id of ids?.toArray() ?? []) byClient.set(id, userId);
  }
  return (client) => byClient.get(client) ?? null;
}

export function authorRanges(
  fragment: Y.XmlFragment,
  doc: PMNode,
  userOf: (client: number) => string | null,
): AuthorRange[] | null {
  const out: AuthorRange[] = [];
  const push = (from: number, to: number, userId: string) => {
    const last = out.at(-1);
    if (last && last.userId === userId && last.to === from) last.to = to;
    else out.push({ from, to, userId });
  };

  // Returns the position after the parent's content, or null on a mismatch.
  const walk = (parent: Y.XmlFragment | Y.XmlElement, start: number): number | null => {
    let pos = start;
    for (const child of parent.toArray() as YChild[]) {
      if (isElement(child)) {
        const node = doc.nodeAt(pos);
        if (!node || node.type.name !== child.nodeName) return null;
        if (!node.isLeaf) {
          const end = walk(child, pos + 1);
          if (end !== pos + node.nodeSize - 1) return null;
        }
        pos += node.nodeSize;
      } else {
        // Internal linked list of the text's items: the only place the inserting client shows.
        let item = (child as unknown as { _start: YItem | null })._start;
        for (; item; item = item.right) {
          if (item.deleted || !item.countable) continue;
          const userId = userOf(item.id.client);
          if (userId) push(pos, pos + item.length, userId);
          pos += item.length;
        }
      }
    }
    return pos;
  };

  return walk(fragment, 0) === doc.content.size ? out : null;
}

type YItem = {
  id: { client: number };
  length: number;
  deleted: boolean;
  countable: boolean;
  right: YItem | null;
};
