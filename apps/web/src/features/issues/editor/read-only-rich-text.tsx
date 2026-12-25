/**
 * Rich text for people who aren't signed in (public documents, DOC21): the shared schema and
 * nothing else, so no mention pickers, uploads or collaboration, and no calls for the viewer.
 */
import { editorExtensions, type JSONContent } from "@clyra/richtext";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect } from "react";
import "katex/dist/katex.min.css";
import "./editor.css";

export function ReadOnlyRichText({
  content,
  label,
  className,
}: {
  content: JSONContent;
  label: string;
  className?: string;
}) {
  const editor = useEditor({
    editable: false,
    shouldRerenderOnTransaction: false,
    extensions: editorExtensions(),
    content,
    editorProps: {
      attributes: { role: "document", "aria-label": label, class: "rich-text outline-none" },
    },
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setContent(content, { emitUpdate: false });
  }, [editor, content]);
  return <EditorContent editor={editor} className={className} />;
}
