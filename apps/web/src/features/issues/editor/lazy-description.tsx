import { type ComponentType, useEffect, useState } from "react";
import { ReactionPills } from "../components/reactions.tsx";

type Props = { workspaceId: string; issueId: string; viewerId: string; fallback: string | null };

// The editor (Tiptap, syntax highlighting, KaTeX, emoji data) is most of the app's code, so it
// loads with the first issue opened. Only a successful import is cached: if it fails (offline),
// the next attempt imports again.
let loading: Promise<ComponentType<Props>> | null = null;
function loadEditor(): Promise<ComponentType<Props>> {
  loading ??= import("./description-editor.tsx").then(
    (m) => m.DescriptionEditor,
    (err) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

/**
 * The description editor, loaded on demand. Until it arrives (or while its code can't be fetched,
 * e.g. offline) the markdown copy is shown, and loading is retried when the browser is back online.
 */
export function LazyDescriptionEditor(props: Props) {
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
    <>
      <div className="mt-3 min-h-24 whitespace-pre-wrap text-[14px] leading-relaxed text-foreground/90">
        {props.fallback}
      </div>
      <div className="mt-3">
        <ReactionPills
          workspaceId={props.workspaceId}
          issueId={props.issueId}
          viewerId={props.viewerId}
        />
      </div>
    </>
  );
}
