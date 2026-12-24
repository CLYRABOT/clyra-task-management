import type { EmojiItem, EmojiOptions } from "@tiptap/extension-emoji";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

type EmojiChoice = ListItem & { name: string };

const LIMIT = 8;

/** Emoji whose shortcode or tags start with the query, shortcode matches first. */
export function searchEmoji(emojis: EmojiItem[], query: string, limit = LIMIT): EmojiItem[] {
  const q = query.toLowerCase();
  const byName: EmojiItem[] = [];
  const byTag: EmojiItem[] = [];
  for (const e of emojis) {
    if (!e.emoji) continue;
    if (e.shortcodes.some((s) => s.startsWith(q))) byName.push(e);
    else if (e.tags.some((t) => t.startsWith(q))) byTag.push(e);
    if (byName.length >= limit) break;
  }
  return [...byName, ...byTag].slice(0, limit);
}

/** `:smi` → picker of matching emoji; Enter inserts the emoji. */
export const emojiSuggestion: EmojiOptions["suggestion"] = {
  char: ":",
  allowSpaces: false,
  items: ({ editor, query }) => {
    if (query.length < 1) return [];
    const all = (editor.storage as unknown as { emoji: { emojis: EmojiItem[] } }).emoji.emojis;
    return searchEmoji(all, query).map(
      (e): EmojiChoice => ({
        id: e.name,
        name: e.name,
        title: `:${e.shortcodes.find((c) => c.startsWith(query.toLowerCase())) ?? e.shortcodes[0] ?? e.name}:`,
        icon: e.emoji,
      }),
    );
  },
  command: ({ editor, range, props }) => {
    editor
      .chain()
      .focus()
      .insertContentAt(range, [
        { type: "emoji", attrs: { name: (props as EmojiChoice).name } },
        { type: "text", text: " " },
      ])
      .run();
  },
  render: listRenderer<EmojiChoice>(
    "Emoji",
    "No emoji found",
  ) as EmojiOptions["suggestion"]["render"],
};
