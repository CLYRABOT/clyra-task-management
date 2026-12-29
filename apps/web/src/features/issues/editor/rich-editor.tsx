import { editorExtensions, FRAGMENT, isEmptyDoc, type JSONContent } from "@clyra/richtext";
import { toast } from "@clyra/ui/components/sonner";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { type AnyExtension, type Editor, Extension } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import FileHandler from "@tiptap/extension-file-handler";
import Placeholder from "@tiptap/extension-placeholder";
import { UndoRedo } from "@tiptap/extensions";
import {
  EditorContent,
  type Editor as ReactEditor,
  ReactNodeViewRenderer,
  useEditor,
} from "@tiptap/react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as Y from "yjs";
import { userHexColor } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { AuthorHighlight } from "./author-highlight.ts";
import { EditorBubbleMenu } from "./bubble-menu.tsx";
import { emojiSuggestion } from "./emoji-suggestion.ts";
import { FileCard } from "./file-card.tsx";
import { ImageView } from "./image-view.tsx";
import { appLinkPaste, LinkMenu } from "./link-menu.tsx";
import { MathDialog, type MathEdit } from "./math-dialog.tsx";
import {
  DocumentMentionView,
  EntityMentionView,
  MentionView,
  mentionSuggestion,
} from "./mention.tsx";
import { SlashCommands } from "./slash-commands.tsx";
import { moveColumn, moveRow, type TableTarget, tableTarget } from "./table-actions.ts";
import { TableControls } from "./table-controls.tsx";
import { insertFiles } from "./uploads.ts";
import "katex/dist/katex.min.css";
import "./editor.css";

/** Run a table action when the cursor is in a table; otherwise let the key through. */
function withTable(editor: Editor, fn: (t: TableTarget) => boolean): boolean {
  const t = tableTarget(editor.state);
  return t ? fn(t) : false;
}

/** Yjs co-editing with carets and author highlights, or local undo history without it. */
function syncExtensions(
  collab: { doc: Y.Doc; provider: HocuspocusProvider } | undefined,
  userName: string,
): AnyExtension[] {
  if (!collab) return [UndoRedo];
  return [
    Collaboration.configure({ document: collab.doc, field: FRAGMENT }),
    CollaborationCaret.configure({
      provider: collab.provider,
      user: { name: userName, color: userHexColor(userName) },
    }),
    AuthorHighlight.configure({ doc: collab.doc }),
  ];
}

function editorAttributes(
  label: string,
  canEdit: boolean,
  className: string | undefined,
): Record<string, string> {
  return {
    role: "textbox",
    "aria-label": label,
    "aria-multiline": "true",
    ...(canEdit ? {} : { "aria-readonly": "true" }),
    class: `rich-text outline-none ${className ?? ""}`,
  };
}

export type RichEditorHandle = {
  /** Open the file picker and insert the chosen files at the cursor. */
  pickFiles: (kind: "image" | "file") => void;
  getJSON: () => JSONContent | null;
  isEmpty: () => boolean;
  clear: () => void;
  /** Replace the text, e.g. to give back a comment the server refused. */
  setContent: (body: JSONContent) => void;
  focus: () => void;
};

type Props = {
  /** Co-edited through Yjs (descriptions). Without it the editor holds `content` locally. */
  collab?: { doc: Y.Doc; provider: HocuspocusProvider };
  /** Initial (and, when read-only, live) content of a local editor. */
  content?: JSONContent;
  canEdit: boolean;
  workspaceId: string;
  /** Where uploads are attached. Without it (a project draft) files can't be added yet. */
  issueId?: string;
  label: string;
  placeholder?: string;
  className?: string;
  autofocus?: boolean;
  /** Mod-Enter. */
  onSubmit?: () => void;
  /** Escape, when no menu is open. */
  onCancel?: () => void;
  /** Called on every change with whether the document is empty. */
  onEmptyChange?: (empty: boolean) => void;
  /** Documents (DOC17): comment on the selection, from the bubble menu or Mod-Alt-M. */
  onComment?: () => void;
  /** Hands out the editor instance (and null once it's gone), for the comment rail. */
  onEditor?: (editor: ReactEditor | null) => void;
};

/**
 * The rich text editor: markdown shortcuts, `/` block menu, `:` emoji, `@` mentions, a formatting
 * bubble on selection, uploads by paste, drop or picker, math, tables, checklists, callouts.
 * Co-edited live when given a Yjs document, otherwise a local editor (comments).
 */
export const RichEditor = forwardRef<RichEditorHandle, Props>(function RichEditor(
  {
    collab,
    content,
    canEdit,
    workspaceId,
    issueId,
    label,
    placeholder = "",
    className,
    autofocus,
    onSubmit,
    onCancel,
    onEmptyChange,
    onComment,
    onEditor,
  },
  ref,
) {
  const me = useMe();
  // Handlers change every render; the editor is built once, so it reads them through a ref.
  const handlers = useRef({ onSubmit, onCancel, onEmptyChange, onComment });
  handlers.current = { onSubmit, onCancel, onEmptyChange, onComment };
  const fileInput = useRef<HTMLInputElement>(null);
  const pickKind = useRef<"image" | "file">("file");
  const [math, setMath] = useState<MathEdit | null>(null);
  const [linkRequest, setLinkRequest] = useState(0);
  const editorRef = useRef<ReactEditor | null>(null);
  const container = useRef<HTMLDivElement>(null);
  // What had focus when the editor was asked for. It loads lazily, so by the time it exists the
  // user may have moved on (opened a picker beside it); autofocus mustn't steal that focus.
  const focusAtMount = useRef(typeof document === "undefined" ? null : document.activeElement);
  const workspaceKey = me.workspaces.find((w) => w.id === workspaceId)?.urlKey;

  const upload = (files: File[], pos: number | null) => {
    const editor = editorRef.current;
    if (!editor || !files.length) return;
    if (!issueId) {
      toast.info("Files can be added once this is created");
      return;
    }
    const pending = insertFiles(editor, issueId, files, pos, (message) => toast.error(message));
    toast.promise(pending, {
      loading:
        files.length === 1 ? `Uploading ${files[0]?.name}…` : `Uploading ${files.length} files…`,
      success: () => (files.length === 1 ? "Uploaded" : `${files.length} files uploaded`),
      error: "Upload failed",
    });
  };
  const pickFiles = (kind: "image" | "file") => {
    const input = fileInput.current;
    if (!input) return;
    if (!issueId) {
      toast.info("Files can be added once this is created");
      return;
    }
    pickKind.current = kind;
    input.accept = kind === "image" ? "image/png,image/jpeg,image/gif,image/webp" : "";
    input.click();
  };
  useImperativeHandle(ref, () => ({
    pickFiles,
    getJSON: () => editorRef.current?.getJSON() ?? null,
    isEmpty: () => {
      const json = editorRef.current?.getJSON();
      return !json || isEmptyDoc(json);
    },
    clear: () => editorRef.current?.commands.clearContent(true),
    setContent: (body) => editorRef.current?.commands.setContent(body, { emitUpdate: true }),
    focus: () => editorRef.current?.commands.focus("end"),
  }));

  const editor = useEditor(
    {
      editable: canEdit,
      shouldRerenderOnTransaction: false,
      onCreate: ({ editor: e }) => {
        const active = document.activeElement;
        if (autofocus && (active === document.body || active === focusAtMount.current))
          e.commands.focus("end");
      },
      ...(!collab && content && { content }),
      onUpdate: ({ editor: e }) => handlers.current.onEmptyChange?.(isEmptyDoc(e.getJSON())),
      extensions: [
        ...editorExtensions({
          emojiSuggestion,
          onMathClick: (kind, latex, pos) => setMath({ kind, latex, pos }),
          fileAttachmentView: ReactNodeViewRenderer(FileCard),
          imageView: ReactNodeViewRenderer(ImageView),
          mentionSuggestion: mentionSuggestion(workspaceId, issueId, workspaceKey),
          mentionView: ReactNodeViewRenderer(MentionView),
          documentMentionView: ReactNodeViewRenderer(DocumentMentionView),
          entityMentionView: ReactNodeViewRenderer(EntityMentionView),
        }),
        appLinkPaste(workspaceKey),
        ...syncExtensions(collab, me.user.name),
        Placeholder.configure({
          placeholder: ({ node }) =>
            node.type.name === "detailsSummary" ? "Summary" : placeholder,
          includeChildren: true,
        }),
        SlashCommands.configure({
          pickFiles,
          insertMath: () => setMath({ kind: "block", latex: "", pos: null }),
        }),
        FileHandler.configure({
          onPaste: (_editor, files) => upload(files, null),
          onDrop: (_editor, files, pos) => upload(files, pos),
        }),
        Extension.create({
          name: "clyraShortcuts",
          addKeyboardShortcuts: () => ({
            "Ctrl-Alt-Shift-ArrowUp": ({ editor: e }) => withTable(e, (t) => moveRow(e, t, -1)),
            "Ctrl-Alt-Shift-ArrowDown": ({ editor: e }) => withTable(e, (t) => moveRow(e, t, 1)),
            "Ctrl-Alt-Shift-ArrowLeft": ({ editor: e }) =>
              withTable(e, (t) => moveColumn(e, t, -1)),
            "Ctrl-Alt-Shift-ArrowRight": ({ editor: e }) =>
              withTable(e, (t) => moveColumn(e, t, 1)),
            "Mod-Enter": () => {
              if (!handlers.current.onSubmit) return false;
              handlers.current.onSubmit();
              return true;
            },
            Escape: () => {
              if (!handlers.current.onCancel) return false;
              handlers.current.onCancel();
              return true;
            },
            "Mod-Alt-m": ({ editor: e }) => {
              if (!handlers.current.onComment || e.state.selection.empty) return false;
              handlers.current.onComment();
              return true;
            },
            "Mod-k": ({ editor: e }) => {
              if (e.state.selection.empty) return false;
              setLinkRequest((n) => n + 1);
              return true;
            },
            // Inline formula from the selection, or an empty one to fill in.
            "Mod-Shift-m": ({ editor: e }) => {
              const { from, to } = e.state.selection;
              const latex = e.state.doc.textBetween(from, to);
              setMath({ kind: "inline", latex, pos: null });
              return true;
            },
          }),
        }),
      ],
      editorProps: { attributes: editorAttributes(label, canEdit, className) },
    },
    [collab?.doc, collab?.provider],
  );
  editorRef.current = editor;
  // biome-ignore lint/correctness/useExhaustiveDependencies: hand out each new editor once
  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor]);

  // A read-only local editor shows the latest content (someone edited the comment). StrictMode
  // replays effects after useEditor may have destroyed this instance, so check that first.
  useEffect(() => {
    if (!editor || editor.isDestroyed || collab || canEdit || !content) return;
    if (JSON.stringify(editor.getJSON()) !== JSON.stringify(content))
      editor.commands.setContent(content, { emitUpdate: false });
  }, [editor, collab, canEdit, content]);

  // The server may downgrade to read-only after the editor opened (local-first).
  if (editor && !editor.isDestroyed && editor.isEditable !== canEdit) editor.setEditable(canEdit);

  const saveMath = (edit: MathEdit) => {
    setMath(null);
    if (!editor) return;
    const chain = editor.chain().focus();
    if (edit.pos === null) {
      if (!edit.latex) return;
      if (edit.kind === "inline")
        chain.deleteSelection().insertInlineMath({ latex: edit.latex }).run();
      else chain.insertBlockMath({ latex: edit.latex }).run();
      return;
    }
    if (edit.kind === "inline") {
      if (edit.latex) chain.updateInlineMath({ latex: edit.latex, pos: edit.pos }).run();
      else chain.deleteInlineMath({ pos: edit.pos }).run();
    } else if (edit.latex) chain.updateBlockMath({ latex: edit.latex, pos: edit.pos }).run();
    else chain.deleteBlockMath({ pos: edit.pos }).run();
  };

  const comment = onComment ? () => handlers.current.onComment?.() : undefined;

  return (
    <>
      <div ref={container} className="relative">
        <EditorContent editor={editor} />
        {editor && canEdit && <TableControls editor={editor} container={container} />}
      </div>
      {editor && canEdit && (
        <>
          <EditorBubbleMenu editor={editor} linkRequest={linkRequest} onComment={comment} />
          <LinkMenu
            editor={editor}
            workspaceKey={workspaceKey}
            onEdit={() => setLinkRequest((n) => n + 1)}
            onComment={comment}
          />
        </>
      )}
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          upload(files, null);
        }}
      />
      <MathDialog edit={canEdit ? math : null} onClose={() => setMath(null)} onSave={saveMath} />
    </>
  );
});
