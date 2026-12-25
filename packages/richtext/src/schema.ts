import {
  type AnyExtension,
  Mark,
  mergeAttributes,
  Node,
  type NodeViewRenderer,
} from "@tiptap/core";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import Emoji, { type EmojiOptions, gitHubEmojis, shortcodeToEmoji } from "@tiptap/extension-emoji";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import Mention, { type MentionOptions } from "@tiptap/extension-mention";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { common, createLowlight } from "lowlight";

export const CALLOUT_KINDS = ["note", "tip", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

/**
 * A highlighted note block. Markdown: a GitHub alert (`> [!NOTE]`), which GitHub, GitLab and most
 * renderers display as a callout and the rest show as a quote.
 */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (el) => {
          const kind = el.getAttribute("data-kind");
          return CALLOUT_KINDS.includes(kind as CalloutKind) ? kind : "note";
        },
        renderHTML: (attrs) => ({ "data-kind": attrs.kind }),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-callout": "" }),
    0,
  ],
  renderMarkdown: (node, h) => {
    const kind = String(node.attrs?.kind ?? "note").toUpperCase();
    const body = h
      .renderChildren(node.content ?? [], "\n\n")
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"));
    return [`> [!${kind}]`, ...body].join("\n");
  },
});

/**
 * An uploaded file shown as a card. Markdown: a plain link, so the derived copy still leads to it.
 */
export const FileAttachment = Node.create({
  name: "fileAttachment",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      href: { default: null },
      name: { default: "file" },
      size: { default: null },
      mime: { default: null },
    };
  },
  parseHTML: () => [
    {
      tag: "a[data-file-attachment]",
      getAttrs: (el) => ({
        href: el.getAttribute("href"),
        name: el.getAttribute("data-name") ?? el.textContent,
        size: Number(el.getAttribute("data-size")) || null,
        mime: el.getAttribute("data-mime"),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "a",
    {
      "data-file-attachment": "",
      href: node.attrs.href,
      "data-name": node.attrs.name,
      "data-size": node.attrs.size,
      "data-mime": node.attrs.mime,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    node.attrs.name,
  ],
  renderMarkdown: (node) => {
    const name = String(node.attrs?.name ?? "file").replace(/[[\]\\]/g, "\\$&");
    return node.attrs?.href ? `[${name}](${node.attrs.href})` : name;
  },
});

/** Collapsible sections. Markdown: an HTML `<details>` block, which GitHub-style renderers fold. */
const MarkdownDetails = Details.extend({
  renderMarkdown: (node, h) =>
    `<details>\n${h.renderChildren(node.content ?? [], "\n\n")}\n</details>`,
});
const MarkdownDetailsSummary = DetailsSummary.extend({
  renderMarkdown: (node, h) => `<summary>${h.renderChildren(node.content ?? [])}</summary>`,
});
const MarkdownDetailsContent = DetailsContent.extend({
  renderMarkdown: (node, h) => h.renderChildren(node.content ?? [], "\n\n"),
});

/** Emoji nodes become the character itself in markdown (Tiptap writes `:shortcode:`). */
const UnicodeEmoji = Emoji.extend({
  renderMarkdown: (node) => {
    const name = node.attrs?.name;
    if (!name) return "";
    return shortcodeToEmoji(name, gitHubEmojis)?.emoji ?? `:${name}:`;
  },
});

/**
 * A mention of a workspace member. `id` is the user id; `label` is their name when mentioned, a
 * fallback for places that can't look the current name up. Markdown: `@Name`.
 */
const UserMention = Mention.extend({
  renderMarkdown: (node) => `@${String(node.attrs?.label ?? node.attrs?.id ?? "someone")}`,
});

/**
 * A link to an issue, project or initiative, from the `@` picker or a pasted in-app URL. `kind`
 * says which; `label` is the issue identifier or the name when mentioned, and `href` its path. The
 * editor shows the live title and status. Markdown: a plain link, like a document mention.
 */
export const EntityMention = Node.create({
  name: "entityMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: "issue" },
      id: { default: null },
      label: { default: "" },
      href: { default: null },
    };
  },
  parseHTML: () => [
    {
      tag: "a[data-entity-mention]",
      getAttrs: (el) => ({
        kind: el.getAttribute("data-entity-mention") || "issue",
        id: el.getAttribute("data-id"),
        label: el.textContent ?? "",
        href: el.getAttribute("href"),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "a",
    { "data-entity-mention": node.attrs.kind, "data-id": node.attrs.id, href: node.attrs.href },
    node.attrs.label || "Link",
  ],
  renderText: ({ node }) => String(node.attrs.label || "Link"),
  renderMarkdown: (node) => {
    const label = String(node.attrs?.label || "Link").replace(/[[\]\\]/g, "\\$&");
    return node.attrs?.href ? `[${label}](${node.attrs.href})` : label;
  },
});

/**
 * A link to a workspace document (DOC14), inserted from the `@` picker. `label` is the title when
 * mentioned and `href` the document's path; the editor shows the current title only to people who
 * can open it. Markdown: a plain link, so exports and the derived copy still lead to it.
 */
export const DocumentMention = Node.create({
  name: "documentMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      id: { default: null },
      label: { default: "" },
      href: { default: null },
    };
  },
  parseHTML: () => [
    {
      tag: "a[data-document-mention]",
      getAttrs: (el) => ({
        id: el.getAttribute("data-id"),
        label: el.textContent ?? "",
        href: el.getAttribute("href"),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "a",
    { "data-document-mention": "", "data-id": node.attrs.id, href: node.attrs.href },
    node.attrs.label || "Document",
  ],
  renderText: ({ node }) => String(node.attrs.label || "Document"),
  renderMarkdown: (node) => {
    const label = String(node.attrs?.label || "Document").replace(/[[\]\\]/g, "\\$&");
    return node.attrs?.href ? `[${label}](${node.attrs.href})` : label;
  },
});

/**
 * Where an inline comment thread is anchored (D26): a mark carrying the thread id, so the anchor
 * moves with edits and collaborators. Threads may overlap. Markdown: just the text.
 */
export const CommentThreadMark = Mark.create({
  name: "commentThread",
  inclusive: false,
  excludes: "",
  addAttributes() {
    return {
      threadId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-comment-thread"),
        renderHTML: (attrs) => ({ "data-comment-thread": attrs.threadId }),
      },
    };
  },
  parseHTML: () => [{ tag: "span[data-comment-thread]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "span",
    mergeAttributes(HTMLAttributes, { class: "comment-anchor" }),
    0,
  ],
  renderMarkdown: (node, h) => h.renderChildren(node),
});

export const lowlight = createLowlight(common);

export type EditorUiOptions = {
  /** Emoji picker shown after `:` (browser only). */
  emojiSuggestion?: EmojiOptions["suggestion"];
  /** Called when a math formula is clicked, to edit it. */
  onMathClick?: (kind: "inline" | "block", latex: string, pos: number) => void;
  /** Interactive view for uploaded files (the default is a plain link). */
  fileAttachmentView?: NodeViewRenderer;
  /** Interactive view for images (resize, toolbar). */
  imageView?: NodeViewRenderer;
  /** Member picker shown after `@` (browser only). */
  mentionSuggestion?: MentionOptions["suggestion"];
  /** Live view for mentions (shows the member's current name). */
  mentionView?: NodeViewRenderer;
  /** Live view for document mentions (current title, or nothing for people without access). */
  documentMentionView?: NodeViewRenderer;
  /** Live view for issue, project and initiative mentions. */
  entityMentionView?: NodeViewRenderer;
};

/**
 * Editor extensions that define the document schema. UI-only extensions (placeholder, carets,
 * menus) are added by the editor on top; they don't change the schema.
 */
export function editorExtensions(ui: EditorUiOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      // Yjs keeps the undo history in collaborative editing.
      undoRedo: false,
      codeBlock: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Highlight,
    (ui.imageView ? Image.extend({ addNodeView: () => ui.imageView ?? null }) : Image).configure({
      inline: false,
      allowBase64: false,
    }),
    ui.fileAttachmentView
      ? FileAttachment.extend({ addNodeView: () => ui.fileAttachmentView ?? null })
      : FileAttachment,
    Callout,
    MarkdownDetails.configure({ persist: true }),
    MarkdownDetailsSummary,
    MarkdownDetailsContent,
    InlineMath.configure({
      onClick: (node, pos) => ui.onMathClick?.("inline", String(node.attrs.latex ?? ""), pos),
    }),
    BlockMath.configure({
      onClick: (node, pos) => ui.onMathClick?.("block", String(node.attrs.latex ?? ""), pos),
    }),
    (ui.mentionView
      ? UserMention.extend({ addNodeView: () => ui.mentionView ?? null })
      : UserMention
    ).configure({
      HTMLAttributes: { class: "mention" },
      ...(ui.mentionSuggestion && { suggestion: ui.mentionSuggestion }),
    }),
    CommentThreadMark,
    ui.documentMentionView
      ? DocumentMention.extend({ addNodeView: () => ui.documentMentionView ?? null })
      : DocumentMention,
    ui.entityMentionView
      ? EntityMention.extend({ addNodeView: () => ui.entityMentionView ?? null })
      : EntityMention,
    UnicodeEmoji.configure({
      emojis: gitHubEmojis,
      enableEmoticons: true,
      ...(ui.emojiSuggestion && { suggestion: ui.emojiSuggestion }),
    }),
  ];
}
