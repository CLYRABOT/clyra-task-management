/** The read-only renderer, loaded on demand: Tiptap is a large chunk. */
import { lazy, Suspense } from "react";

const ReadOnlyRichText = lazy(() =>
  import("./read-only-rich-text.tsx").then((m) => ({ default: m.ReadOnlyRichText })),
);

export function LazyReadOnlyRichText(props: Parameters<typeof ReadOnlyRichText>[0]) {
  return (
    <Suspense fallback={<div className="min-h-20" />}>
      <ReadOnlyRichText {...props} />
    </Suspense>
  );
}
