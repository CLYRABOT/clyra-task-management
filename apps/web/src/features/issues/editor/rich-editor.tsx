import { editorExtensions, FRAGMENT } from "@clyra/richtext";
import { toast } from "@clyra/ui/components/sonner";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { type Editor, Extension } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import FileHandler from "@tiptap/extension-file-handler";
import Placeholder from "@tiptap/extension-placeholder";
import {
  EditorContent,
  type Editor as ReactEditor,
  ReactNodeViewRenderer,
  useEditor,
} from "@tiptap/react";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import type * as Y from "yjs";
import { userHexColor } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { EditorBubbleMenu } from "./bubble-menu.tsx";
import { emojiSuggestion } from "./emoji-suggestion.ts";
import { FileCard } from "./file-card.tsx";
import { ImageView } from "./image-view.tsx";
import { MathDialog, type MathEdit } from "./math-dialog.tsx";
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

export type RichEditorHandle = {
  /** Open the file picker and insert the chosen files at the cursor. */
  pickFiles: (kind: "image" | "file") => void;
};

/**
 * The co-edited rich text editor: markdown shortcuts, `/` block menu, `:` emoji, a formatting
 * bubble on selection, uploads by paste, drop or picker, math, tables, checklists, callouts.
 */
export const RichEditor = forwardRef<
  RichEditorHandle,
  {
    doc: Y.Doc;
    provider: HocuspocusProvider;
    canEdit: boolean;
    issueId: string;
    label: string;
    placeholder: string;
    className?: string;
  }
>(function RichEditor({ doc, provider, canEdit, issueId, label, placeholder, className }, ref) {
  const me = useMe();
  const fileInput = useRef<HTMLInputElement>(null);
  const pickKind = useRef<"image" | "file">("file");
  const [math, setMath] = useState<MathEdit | null>(null);
  const [linkRequest, setLinkRequest] = useState(0);
  const editorRef = useRef<ReactEditor | null>(null);
  const container = useRef<HTMLDivElement>(null);

  const upload = (files: File[], pos: number | null) => {
    const editor = editorRef.current;
    if (!editor || !files.length) return;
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
    pickKind.current = kind;
    input.accept = kind === "image" ? "image/png,image/jpeg,image/gif,image/webp" : "";
    input.click();
  };
  useImperativeHandle(ref, () => ({ pickFiles }));

  const editor = useEditor(
    {
      editable: canEdit,
      shouldRerenderOnTransaction: false,
      extensions: [
        ...editorExtensions({
          emojiSuggestion,
          onMathClick: (kind, latex, pos) => setMath({ kind, latex, pos }),
          fileAttachmentView: ReactNodeViewRenderer(FileCard),
          imageView: ReactNodeViewRenderer(ImageView),
        }),
        Collaboration.configure({ document: doc, field: FRAGMENT }),
        CollaborationCaret.configure({
          provider,
          user: { name: me.user.name, color: userHexColor(me.user.name) },
        }),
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
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-label": label,
          "aria-multiline": "true",
          ...(canEdit ? {} : { "aria-readonly": "true" }),
          class: `rich-text outline-none ${className ?? ""}`,
        },
      },
    },
    [doc, provider],
  );
  editorRef.current = editor;

  // The server may downgrade to read-only after the editor opened (local-first).
  if (editor && editor.isEditable !== canEdit) editor.setEditable(canEdit);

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

  return (
    <>
      <div ref={container} className="relative">
        <EditorContent editor={editor} />
        {editor && canEdit && <TableControls editor={editor} container={container} />}
      </div>
      {editor && canEdit && <EditorBubbleMenu editor={editor} linkRequest={linkRequest} />}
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
