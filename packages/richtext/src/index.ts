/**
 * The rich-text format shared by the browser editor and the server. Both sides build the editor
 * schema from `editorExtensions()`, so a node the editor can create is always a node the server can
 * read and write (a mismatch would silently drop content when converting).
 *
 * Storage: the Yjs document (collaborative state, kept in `rich_doc`) is the source of truth;
 * markdown is a derived copy for lists, search, email and the API.
 */
import { type AnyExtension, getSchema, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

/** The Yjs fragment the editor binds to. Tiptap's Collaboration extension defaults to this name. */
export const FRAGMENT = "default";

/** Longest markdown we derive or seed from; keeps a runaway document from bloating rows and jobs. */
export const MAX_MARKDOWN_LENGTH = 100_000;

/**
 * Editor extensions that define the document schema. UI-only extensions (placeholder, collaboration
 * carets) are added by the editor on top; they don't change the schema.
 */
export function editorExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      // Yjs keeps the undo history in collaborative editing.
      undoRedo: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
    }),
  ];
}

let cached: { manager: MarkdownManager; schema: ReturnType<typeof getSchema> } | null = null;
function tools() {
  if (!cached) {
    const extensions = editorExtensions();
    cached = { manager: new MarkdownManager({ extensions }), schema: getSchema(extensions) };
  }
  return cached;
}

export function markdownToJSON(markdown: string): JSONContent {
  const json = tools().manager.parse(markdown.slice(0, MAX_MARKDOWN_LENGTH));
  // An empty string parses to an empty doc; the schema still wants one paragraph.
  return json.content?.length ? json : { type: "doc", content: [{ type: "paragraph" }] };
}

export function jsonToMarkdown(json: JSONContent): string {
  return tools().manager.serialize(json).trim().slice(0, MAX_MARKDOWN_LENGTH);
}

/** A Yjs update that creates a document with this markdown's content (seeding a new rich doc). */
export function markdownToYUpdate(markdown: string): Uint8Array {
  const doc = prosemirrorJSONToYDoc(tools().schema, markdownToJSON(markdown), FRAGMENT);
  return Y.encodeStateAsUpdate(doc);
}

/** Markdown for a stored Yjs state (the derived copy). */
export function yStateToMarkdown(state: Uint8Array): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return jsonToMarkdown(yDocToProsemirrorJSON(doc, FRAGMENT) as JSONContent);
}

/** Document names: `<kind>:<id>:<field>`. Only issue descriptions exist so far. */
export type RichDocRef = { kind: "issue"; id: string; field: "description" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function richDocName(ref: RichDocRef): string {
  return `${ref.kind}:${ref.id}:${ref.field}`;
}

export function parseRichDocName(name: string): RichDocRef | null {
  const [kind, id, field, ...rest] = name.split(":");
  if (rest.length || kind !== "issue" || field !== "description" || !id || !UUID.test(id))
    return null;
  return { kind, id, field };
}
