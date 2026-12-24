import { richDocName } from "@clyra/richtext";
import { RichEditor } from "./rich-editor.tsx";
import { useCollabDoc } from "./use-collab-doc.ts";

const SURFACE = "min-h-16 text-[14px] leading-relaxed text-foreground/90";

/**
 * A project's description, co-edited live like an issue's. `fallback` is the markdown copy, shown
 * until the document is ready or if access is refused.
 */
export function ProjectDescriptionEditor({
  workspaceId,
  projectId,
  fallback,
}: {
  workspaceId: string;
  projectId: string;
  fallback: string | null;
}) {
  const doc = useCollabDoc(richDocName({ kind: "project", id: projectId, field: "description" }));
  if (doc.status !== "ready") {
    return (
      <div className={`${SURFACE} whitespace-pre-wrap`} aria-busy={doc.status === "loading"}>
        {fallback || <span className="text-muted-foreground/60">Add a description…</span>}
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
        label="Project description"
        placeholder="Add a description… Type / for blocks, @ to mention"
        className={SURFACE}
      />
      {!doc.live && doc.canEdit && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          Offline — changes are saved on this device and sync when you reconnect
        </p>
      )}
    </div>
  );
}
