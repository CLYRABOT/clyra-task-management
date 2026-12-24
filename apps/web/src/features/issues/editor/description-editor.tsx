import { editorExtensions, FRAGMENT, richDocName } from "@clyra/richtext";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor } from "@tiptap/react";
import { userHexColor } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCollabDoc } from "./use-collab-doc.ts";
import "./editor.css";

const SURFACE = "mt-3 min-h-24 text-[14px] leading-relaxed text-foreground/90";

/**
 * The issue description, co-edited live (design §5.6). The Yjs document is the source of truth;
 * `fallback` is the markdown snapshot the worker derives from it, shown until the document has
 * synced (and instead of it when the editor can't connect), so the text never pops in late.
 */
export function DescriptionEditor({
  issueId,
  fallback,
}: {
  issueId: string;
  fallback: string | null;
}) {
  const doc = useCollabDoc(richDocName({ kind: "issue", id: issueId, field: "description" }));
  if (doc.status !== "ready") {
    return (
      <div
        className={`${SURFACE} whitespace-pre-wrap`}
        aria-busy={doc.status === "connecting"}
        data-testid="description-fallback"
      >
        {fallback || <span className="text-muted-foreground/60">No description</span>}
      </div>
    );
  }
  // Keyed by provider: Tiptap's collaboration extensions bind to one document for their lifetime.
  return (
    <LiveEditor key={doc.provider.document.guid} provider={doc.provider} canEdit={doc.canEdit} />
  );
}

function LiveEditor({ provider, canEdit }: { provider: HocuspocusProvider; canEdit: boolean }) {
  const me = useMe();
  const editor = useEditor({
    editable: canEdit,
    shouldRerenderOnTransaction: false,
    extensions: [
      ...editorExtensions(),
      Collaboration.configure({ document: provider.document, field: FRAGMENT }),
      CollaborationCaret.configure({
        provider,
        user: { name: me.user.name, color: userHexColor(me.user.name) },
      }),
      Placeholder.configure({ placeholder: "Add description…" }),
    ],
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "Description",
        "aria-multiline": "true",
        ...(canEdit ? {} : { "aria-readonly": "true" }),
        class: `${SURFACE} rich-text outline-none`,
      },
    },
  });
  return <EditorContent editor={editor} />;
}
