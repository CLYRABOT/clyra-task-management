/**
 * The rich-text format shared by the browser editor and the server. Both sides build the editor
 * schema from `editorExtensions()`, so a node the editor can create is always a node the server can
 * read and write (a mismatch would silently drop content when converting).
 *
 * Storage: the Yjs document (collaborative state, kept in `rich_doc`) is the source of truth;
 * markdown is a derived copy for lists, search, email and the API.
 */
export type { JSONContent } from "@tiptap/core";
export { type AuthorRange, authorRanges, clientAuthors } from "./authors/index.ts";
export * from "./convert/index.ts";
export {
  CALLOUT_KINDS,
  Callout,
  type CalloutKind,
  type EditorUiOptions,
  editorExtensions,
  FileAttachment,
  lowlight,
} from "./schema/index.ts";
