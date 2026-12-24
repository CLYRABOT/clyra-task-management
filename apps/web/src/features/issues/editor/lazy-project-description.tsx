import { type ComponentType, useEffect, useState } from "react";

type Props = { workspaceId: string; projectId: string; fallback: string | null };

// Same on-demand loading as the issue description: only a successful import is cached.
let loading: Promise<ComponentType<Props>> | null = null;
function loadEditor(): Promise<ComponentType<Props>> {
  loading ??= import("./project-description-editor.tsx").then(
    (m) => m.ProjectDescriptionEditor,
    (err) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

/** The project description editor, loaded on demand; the markdown copy shows until it arrives. */
export function LazyProjectDescription(props: Props) {
  const [Editor, setEditor] = useState<ComponentType<Props> | null>(null);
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
