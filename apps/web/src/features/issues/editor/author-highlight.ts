/**
 * "Show author names" (DOC19): colours co-edited text by the person who typed it. Off until
 * `setShowAuthors` turns it on. The ranges come from the Yjs document (see `authorRanges`); they're
 * recomputed shortly after the document or its author map changes, and mapped through edits in
 * between so the colours follow typing.
 */
import { authorRanges, clientAuthors, FRAGMENT } from "@clyra/richtext";
import { type Editor, Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type * as Y from "yjs";
import { userHexColor } from "#/shared/components/user-avatar.tsx";

type State = { on: boolean; set: DecorationSet; authors: string[] };
type Meta = { on?: boolean; set?: DecorationSet; authors?: string[] };

const authorKey = new PluginKey<State>("authorHighlight");

/** The colour a user's text gets, also used by the legend. */
export const authorColor = (userId: string) => userHexColor(userId);

export function setShowAuthors(editor: Editor, on: boolean) {
  if (editor.isDestroyed || !authorKey.getState(editor.state)) return;
  editor.view.dispatch(editor.state.tr.setMeta(authorKey, { on } satisfies Meta));
}

/** The people whose text is coloured right now, in document order. */
export function shownAuthors(editor: Editor): string[] {
  return (!editor.isDestroyed && authorKey.getState(editor.state)?.authors) || [];
}

export const AuthorHighlight = Extension.create<{ doc: Y.Doc | null }>({
  name: "authorHighlight",
  addOptions: () => ({ doc: null }),
  addProseMirrorPlugins() {
    const ydoc = this.options.doc;
    if (!ydoc) return [];
    return [
      new Plugin<State>({
        key: authorKey,
        state: {
          init: () => ({ on: false, set: DecorationSet.empty, authors: [] }),
          apply(tr, old) {
            const meta = tr.getMeta(authorKey) as Meta | undefined;
            if (meta?.on === false) return { on: false, set: DecorationSet.empty, authors: [] };
            if (meta?.on) return { ...old, on: true };
            if (meta?.set) return { ...old, set: meta.set, authors: meta.authors ?? old.authors };
            return tr.docChanged ? { ...old, set: old.set.map(tr.mapping, tr.doc) } : old;
          },
        },
        props: { decorations: (state) => authorKey.getState(state)?.set },
        view(view) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const refresh = () => {
            timer = null;
            if (view.isDestroyed || !authorKey.getState(view.state)?.on) return;
            const ranges = authorRanges(
              ydoc.getXmlFragment(FRAGMENT),
              view.state.doc,
              clientAuthors(ydoc),
            );
            // Mid-update the two documents can disagree; the next change tries again.
            if (!ranges) return;
            const set = DecorationSet.create(
              view.state.doc,
              ranges.map((r) =>
                Decoration.inline(r.from, r.to, {
                  class: "author-text",
                  style: `--author-color: ${authorColor(r.userId)}`,
                }),
              ),
            );
            const authors = [...new Set(ranges.map((r) => r.userId))];
            view.dispatch(
              view.state.tr.setMeta(authorKey, { set, authors }).setMeta("addToHistory", false),
            );
          };
          const schedule = () => {
            if (!timer && authorKey.getState(view.state)?.on) timer = setTimeout(refresh, 80);
          };
          const fragment = ydoc.getXmlFragment(FRAGMENT);
          const users = ydoc.getMap("users");
          fragment.observeDeep(schedule);
          users.observeDeep(schedule);
          return {
            update(_view, prev) {
              if (authorKey.getState(view.state)?.on && !authorKey.getState(prev)?.on) schedule();
            },
            destroy() {
              if (timer) clearTimeout(timer);
              fragment.unobserveDeep(schedule);
              users.unobserveDeep(schedule);
            },
          };
        },
      }),
    ];
  },
});
