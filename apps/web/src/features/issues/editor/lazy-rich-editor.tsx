/** The rich editor, loaded on demand (Tiptap is a large chunk) for hosts outside the issue page. */
import { forwardRef, lazy, Suspense } from "react";
import type { RichEditorHandle } from "./rich-editor.tsx";

const RichEditor = lazy(() => import("./rich-editor.tsx").then((m) => ({ default: m.RichEditor })));

type Props = Parameters<typeof RichEditor>[0];

export type { RichEditorHandle };

export const LazyRichEditor = forwardRef<RichEditorHandle, Omit<Props, "ref">>(
  function LazyRichEditor(props, ref) {
    return (
      <Suspense
        fallback={
          <p className="min-h-20 text-[14px] text-muted-foreground/60">{props.placeholder}</p>
        }
      >
        <RichEditor ref={ref} {...props} />
      </Suspense>
    );
  },
);
