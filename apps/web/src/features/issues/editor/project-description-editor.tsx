import { richDocName } from "@clyra/richtext";
import type { Editor } from "@tiptap/react";
import { RichEditor } from "./rich-editor.tsx";
import { useCollabDoc } from "./use-collab-doc.ts";

const SURFACE = "min-h-16 text-[14px] leading-relaxed text-foreground/90";

export type DescriptionEditorProps = {
  workspaceId: string;
  kind: "project" | "initiative" | "document";
  id: string;
  /** The markdown copy, shown until the document is ready or if access is refused. */
  fallback: string | null;
  label: string;
  /** Documents: inline comments (DOC17). */
  onComment?: () => void;
  onEditor?: (editor: Editor | null) => void;
};

/** A project's or initiative's description, co-edited live like an issue's. */
export function DescriptionEditor({
  workspaceId,
  kind,
  id,
  fallback,
  label,
  onComment,
  onEditor,
}: DescriptionEditorProps) {
  const doc = useCollabDoc(
    kind === "document"
      ? richDocName({ kind, id, field: "body" })
      : richDocName({ kind, id, field: "description" }),
  );
  const empty = kind === "document" ? "Start writing…" : "Add a description…";
  if (doc.status !== "ready") {
    return (
      <div className={`${SURFACE} whitespace-pre-wrap`} aria-busy={doc.status === "loading"}>
        {fallback || <span className="text-muted-foreground/60">{empty}</span>}
      </div>
    );
  }
  return (
    <div>
      <RichEditor
        key={doc.doc.guid}
        collab={{ doc: doc.doc, provider: doc.provider }}
        canEdit={doc.canEdit}
        workspaceId={workspaceId}
        label={label}
        placeholder={`${empty} Type / for blocks, @ to mention`}
        className={SURFACE}
        onComment={doc.canEdit ? onComment : undefined}
        onEditor={onEditor}
      />
      {!doc.live && doc.canEdit && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          Offline — changes are saved on this device and sync when you reconnect
        </p>
      )}
    </div>
  );
}
