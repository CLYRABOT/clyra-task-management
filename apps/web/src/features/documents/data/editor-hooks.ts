/** State read off a document's live body editor. */
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { setShowAuthors, shownAuthors } from "#/features/issues/index.ts";

/** Author names (DOC19): turns the marks on or off and lists the authors shown in the body. */
export function useShownAuthors(editor: Editor | null, showAuthors: boolean): string[] {
  const [authors, setAuthors] = useState<string[]>([]);
  useEffect(() => {
    if (!editor) return;
    setShowAuthors(editor, showAuthors);
    const read = () =>
      setAuthors((was) => {
        const now = shownAuthors(editor);
        return now.join() === was.join() ? was : now;
      });
    read();
    editor.on("transaction", read);
    return () => {
      editor.off("transaction", read);
    };
  }, [editor, showAuthors]);
  return authors;
}

/** Whether the body is empty, kept up to date as it's edited. */
export function useBodyEmpty(editor: Editor | null): boolean {
  const [bodyEmpty, setBodyEmpty] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const check = () => setBodyEmpty(!editor.isDestroyed && editor.isEmpty);
    check();
    editor.on("update", check);
    return () => {
      editor.off("update", check);
    };
  }, [editor]);
  return bodyEmpty;
}
