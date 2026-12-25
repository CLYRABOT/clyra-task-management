/**
 * The rich-text format shared by the browser editor and the server. Both sides build the editor
 * schema from `editorExtensions()`, so a node the editor can create is always a node the server can
 * read and write (a mismatch would silently drop content when converting).
 *
 * Storage: the Yjs document (collaborative state, kept in `rich_doc`) is the source of truth;
 * markdown is a derived copy for lists, search, email and the API.
 */
import { getSchema, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { Node as PMNode } from "@tiptap/pm/model";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { editorExtensions } from "./schema.ts";

export { type AuthorRange, authorRanges, clientAuthors } from "./authors.ts";
export type { JSONContent } from "@tiptap/core";
export {
  CALLOUT_KINDS,
  Callout,
  type CalloutKind,
  type EditorUiOptions,
  editorExtensions,
  FileAttachment,
  lowlight,
} from "./schema.ts";

/** The Yjs fragment the editor binds to. Tiptap's Collaboration extension defaults to this name. */
export const FRAGMENT = "default";

/** Longest markdown we derive or seed from; keeps a runaway document from bloating rows and jobs. */
export const MAX_MARKDOWN_LENGTH = 100_000;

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
  return collapseBlankLines(tools().manager.serialize(json)).trim().slice(0, MAX_MARKDOWN_LENGTH);
}

/** Some serializers add extra blank lines between blocks; keep one, except inside code fences. */
function collapseBlankLines(markdown: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (!fence || marker.startsWith(fence))) fence = fence ? null : marker;
    if (!fence && line.trim() === "" && out.at(-1)?.trim() === "") continue;
    out.push(line);
  }
  return out.join("\n");
}

/** Largest stored JSON document (comments), in characters of its JSON text. */
export const MAX_DOC_JSON_LENGTH = 200_000;

/**
 * Check a client-sent document against the schema: unknown nodes, marks or attributes and invalid
 * nesting throw. Returns the normalized JSON, which is what gets stored.
 */
export function parseDocJSON(json: unknown): JSONContent {
  if (JSON.stringify(json ?? null).length > MAX_DOC_JSON_LENGTH) throw new Error("too large");
  const node = PMNode.fromJSON(tools().schema, json as Record<string, unknown>);
  if (node.type.name !== "doc") throw new Error("not a document");
  node.check();
  return node.toJSON() as JSONContent;
}

/** Visit every node of a JSON document, depth first. */
function walk(json: JSONContent, visit: (n: JSONContent) => void) {
  visit(json);
  for (const child of json.content ?? []) walk(child, visit);
}

/** User ids mentioned in a document, each once, in order of appearance. */
/** The document without inline comment anchors: a duplicate doesn't carry the threads over. */
export function stripCommentThreads(json: JSONContent): JSONContent {
  const marks = json.marks?.filter((m) => m.type !== "commentThread");
  return {
    ...json,
    ...(json.marks && { marks: marks?.length ? marks : undefined }),
    ...(json.content && { content: json.content.map(stripCommentThreads) }),
  };
}

/** Ids of the comment threads anchored in the document, in document order. */
export function commentThreadIds(json: JSONContent): string[] {
  const out = new Set<string>();
  const walk = (n: JSONContent) => {
    for (const m of n.marks ?? [])
      if (m.type === "commentThread" && typeof m.attrs?.threadId === "string")
        out.add(m.attrs.threadId);
    for (const c of n.content ?? []) walk(c);
  };
  walk(json);
  return [...out];
}

export function mentionedUserIds(json: JSONContent): string[] {
  const ids = new Set<string>();
  walk(json, (n) => {
    if (n.type === "mention" && typeof n.attrs?.id === "string") ids.add(n.attrs.id);
  });
  return [...ids];
}

/** True when a document has nothing worth posting: no text and no atoms (images, files, math). */
export function isEmptyDoc(json: JSONContent): boolean {
  let empty = true;
  walk(json, (n) => {
    if (!empty) return;
    if (n.type === "text" ? Boolean(n.text?.trim()) : n.type && !BLOCK_CONTAINERS.has(n.type))
      empty = false;
  });
  return empty;
}
// Nodes that only hold other content: a document made of just these is empty.
const BLOCK_CONTAINERS = new Set(["doc", "paragraph", "hardBreak", "text"]);

/** A Yjs update that creates a document with this markdown's content (seeding a new rich doc). */
export function markdownToYUpdate(markdown: string): Uint8Array {
  const doc = prosemirrorJSONToYDoc(tools().schema, markdownToJSON(markdown), FRAGMENT);
  return Y.encodeStateAsUpdate(doc);
}

/** A Yjs update that creates a document with this (schema-checked) JSON content. */
export function jsonToYUpdate(json: JSONContent): Uint8Array {
  const doc = prosemirrorJSONToYDoc(tools().schema, json, FRAGMENT);
  return Y.encodeStateAsUpdate(doc);
}

/** The document a stored Yjs state holds. */
export function yStateToJSON(state: Uint8Array): JSONContent {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return yDocToProsemirrorJSON(doc, FRAGMENT) as JSONContent;
}

/** Markdown for a stored Yjs state (the derived copy). */
export function yStateToMarkdown(state: Uint8Array): string {
  return jsonToMarkdown(yStateToJSON(state));
}

/**
 * Document names: `<kind>:<id>:<field>`: issue, project and initiative descriptions, and the body of
 * a document page (`document:<id>:body`).
 */
export const RICH_DOC_KINDS = ["issue", "project", "initiative", "document"] as const;
export type RichDocRef =
  | { kind: "issue" | "project" | "initiative"; id: string; field: "description" }
  | { kind: "document"; id: string; field: "body" };

// Lowercase only: Postgres matches a UUID in any case, so one issue must have one document name.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function richDocName(ref: RichDocRef): string {
  return `${ref.kind}:${ref.id}:${ref.field}`;
}

export function parseRichDocName(name: string): RichDocRef | null {
  const [kind, id, field, ...rest] = name.split(":");
  const known = (RICH_DOC_KINDS as readonly string[]).includes(kind ?? "");
  const expected = kind === "document" ? "body" : "description";
  if (rest.length || !known || field !== expected || !id || !UUID.test(id)) return null;
  return { kind, id, field } as RichDocRef;
}
