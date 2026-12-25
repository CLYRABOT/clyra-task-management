import { type ComponentType, useEffect, useState } from "react";
import type { DescriptionEditorProps } from "./project-description-editor.tsx";

// Same on-demand loading as the issue description: only a successful import is cached.
let loading: Promise<ComponentType<DescriptionEditorProps>> | null = null;
function loadEditor(): Promise<ComponentType<DescriptionEditorProps>> {
  loading ??= import("./project-description-editor.tsx").then(
    (m) => m.DescriptionEditor,
    (err) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

/** A description editor, loaded on demand; the markdown copy shows until it arrives. */
function LazyDescription(props: DescriptionEditorProps) {
  const [Editor, setEditor] = useState<ComponentType<DescriptionEditorProps> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const attempt = () =>
      loadEditor().then(
        (component) => !cancelled && setEditor(() => component),
        () => {},
      );
    void attempt();
    window.addEventListener("online", attempt);
    return () => {
      cancelled = true;
      window.removeEventListener("online", attempt);
    };
  }, []);
  if (Editor) return <Editor {...props} />;
  return (
    <div className="min-h-16 whitespace-pre-wrap text-[14px] leading-relaxed text-foreground/90">
      {props.fallback}
    </div>
  );
}

type Props = { workspaceId: string; fallback: string | null };
type CommentProps = Pick<DescriptionEditorProps, "onComment" | "onEditor">;

export function LazyProjectDescription({ projectId, ...props }: Props & { projectId: string }) {
  return <LazyDescription {...props} kind="project" id={projectId} label="Project description" />;
}

/** A document page's body (DOC9), co-edited live; view-only access gives a read-only editor. */
export function LazyDocumentBody({
  documentId,
  ...props
}: Props & CommentProps & { documentId: string }) {
  return <LazyDescription {...props} kind="document" id={documentId} label="Document body" />;
}

export function LazyInitiativeDescription({
  initiativeId,
  ...props
}: Props & { initiativeId: string }) {
  return (
    <LazyDescription
      {...props}
      kind="initiative"
      id={initiativeId}
      label="Initiative description"
    />
  );
}
