import { type Editor, Extension, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import {
  ChevronsDownUp,
  Code,
  Heading1,
  Heading2,
  Heading3,
  ImageIcon,
  Info,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Paperclip,
  Pilcrow,
  Quote,
  Sigma,
  Table,
} from "lucide-react";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

export type SlashItem = ListItem & {
  keywords?: string[];
  run: (editor: Editor, range: Range) => void;
};

export type SlashOptions = {
  /** Open a file picker and insert what is chosen (images inline, other files as cards). */
  pickFiles: (kind: "image" | "file") => void;
  /** Ask for a formula and insert it. */
  insertMath: () => void;
};

function slashItems(opts: SlashOptions): SlashItem[] {
  const block = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);
  return [
    {
      id: "text",
      title: "Text",
      icon: <Pilcrow />,
      group: "text",
      keywords: ["paragraph", "plain"],
      run: (e, r) => block(e, r).setParagraph().run(),
    },
    ...([1, 2, 3] as const).map((level) => ({
      id: `h${level}`,
      title: `Heading ${level}`,
      icon: [<Heading1 key={1} />, <Heading2 key={2} />, <Heading3 key={3} />][level - 1],
      hint: "#".repeat(level),
      group: "text",
      keywords: ["title", `h${level}`],
      run: (e: Editor, r: Range) => block(e, r).setHeading({ level }).run(),
    })),
    {
      id: "bullet",
      title: "Bulleted list",
      icon: <List />,
      hint: "-",
      group: "list",
      keywords: ["unordered", "ul"],
      run: (e, r) => block(e, r).toggleBulletList().run(),
    },
    {
      id: "ordered",
      title: "Numbered list",
      icon: <ListOrdered />,
      hint: "1.",
      group: "list",
      keywords: ["ordered", "ol"],
      run: (e, r) => block(e, r).toggleOrderedList().run(),
    },
    {
      id: "task",
      title: "Checklist",
      icon: <ListChecks />,
      hint: "[]",
      group: "list",
      keywords: ["todo", "task", "checkbox"],
      run: (e, r) => block(e, r).toggleTaskList().run(),
    },
    {
      id: "image",
      title: "Insert image…",
      icon: <ImageIcon />,
      group: "media",
      keywords: ["picture", "photo", "media", "screenshot"],
      run: (e, r) => {
        block(e, r).run();
        opts.pickFiles("image");
      },
    },
    {
      id: "file",
      title: "Attach files…",
      icon: <Paperclip />,
      group: "media",
      keywords: ["upload", "attachment", "pdf"],
      run: (e, r) => {
        block(e, r).run();
        opts.pickFiles("file");
      },
    },
    {
      id: "quote",
      title: "Blockquote",
      icon: <Quote />,
      hint: ">",
      group: "block",
      keywords: ["quote", "citation"],
      run: (e, r) => block(e, r).toggleBlockquote().run(),
    },
    {
      id: "callout",
      title: "Callout",
      icon: <Info />,
      hint: "!!",
      group: "block",
      keywords: ["note", "info", "warning", "tip"],
      run: (e, r) =>
        block(e, r)
          .insertContent({
            type: "callout",
            attrs: { kind: "note" },
            content: [{ type: "paragraph" }],
          })
          .run(),
    },
    {
      id: "details",
      title: "Collapsible section",
      icon: <ChevronsDownUp />,
      hint: ">>>",
      group: "block",
      keywords: ["toggle", "details", "fold", "accordion"],
      run: (e, r) => block(e, r).setDetails().run(),
    },
    {
      id: "code",
      title: "Code block",
      icon: <Code />,
      hint: "```",
      group: "block",
      keywords: ["snippet", "pre"],
      run: (e, r) => block(e, r).toggleCodeBlock().run(),
    },
    {
      id: "table",
      title: "Table",
      icon: <Table />,
      hint: "|--",
      group: "block",
      keywords: ["grid", "rows", "columns"],
      run: (e, r) => block(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
      id: "divider",
      title: "Divider",
      icon: <Minus />,
      hint: "---",
      group: "block",
      keywords: ["hr", "line", "separator", "rule"],
      run: (e, r) => block(e, r).setHorizontalRule().run(),
    },
    {
      id: "math",
      title: "LaTeX math block",
      icon: <Sigma />,
      hint: "$$",
      group: "block",
      keywords: ["formula", "equation", "katex", "latex"],
      run: (e, r) => {
        block(e, r).run();
        opts.insertMath();
      },
    },
  ];
}

/** Matches "head" in "Heading 1", "todo" in a keyword, … */
export function filterSlashItems<T extends Pick<SlashItem, "title" | "keywords">>(
  items: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) => item.title.toLowerCase().includes(q) || item.keywords?.some((k) => k.startsWith(q)),
  );
}

/** `/` at the start of a line or after a space opens the block menu. */
export const SlashCommands = Extension.create<SlashOptions>({
  name: "slashCommands",
  addOptions: () => ({ pickFiles: () => {}, insertMath: () => {} }),
  addProseMirrorPlugins() {
    const items = slashItems(this.options);
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        pluginKey: new PluginKey("slashCommands"),
        char: "/",
        allow: ({ state }) => !state.selection.$from.parent.type.spec.code,
        items: ({ query }) => filterSlashItems(items, query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: listRenderer<SlashItem>("Insert block", "No matching blocks"),
      }),
    ];
  },
});
