/**
 * Inline comments on a document (DOC17, D26). Each thread is anchored by a `commentThread` mark in
 * the body; on wide screens its card sits in the right margin level with that text, pushed down
 * when cards would overlap, and on narrow screens the threads stack under the body. Threads whose
 * text was deleted, and comments on the whole document, come last.
 */
import { Button } from "@clyra/ui/components/button";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import type { Editor } from "@tiptap/react";
import { MessageSquarePlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type CommentThread,
  LazyCommentComposer,
  LazyCommentThread,
  useDocumentCommentThreads,
} from "#/features/issues/index.ts";

/** A thread being started on the selected text; its anchor is already in the body. */
export type CommentDraft = { id: string; text: string };

const GAP = 8;
const GUESS = 120;
const UUID = /^[0-9a-f-]{36}$/;

export function useWideLayout(query = "(min-width: 1280px)"): boolean {
  return useSyncExternalStore(
    (notify) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", notify);
      return () => m.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Take a thread's anchor out of the body (a draft that was cancelled). */
export function removeAnchor(editor: Editor, threadId: string) {
  const { state } = editor;
  const type = state.schema.marks.commentThread;
  if (!type) return;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    for (const m of node.marks)
      if (m.type === type && m.attrs.threadId === threadId)
        tr.removeMark(pos, pos + node.nodeSize, m);
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

/** Thread ids in the body, in document order, with the top of their first character. */
function anchorsOf(editor: Editor, base: number): Map<string, number> {
  const out = new Map<string, number>();
  editor.state.doc.descendants((node, pos) => {
    for (const m of node.marks) {
      const id = m.type.name === "commentThread" ? (m.attrs.threadId as string | null) : null;
      if (!id || out.has(id)) continue;
      try {
        out.set(id, editor.view.coordsAtPos(pos).top - base);
      } catch {
        out.set(id, 0);
      }
    }
  });
  return out;
}

const sameAnchors = (a: Map<string, number>, b: Map<string, number>) =>
  a.size === b.size && [...a].every(([k, v]) => Math.abs((b.get(k) ?? -1) - v) < 1);

/**
 * Where each anchor is, relative to the top of the rail (`rail` is its ref), again after every
 * edit, resize or layout shift above the body.
 */
function useAnchorTops(
  editor: Editor | null,
  onSelectThread: (id: string) => void,
  threadCount: number,
  draftId: string | undefined,
  margin: boolean,
) {
  const rail = useRef<HTMLDivElement>(null);
  const [anchors, setAnchors] = useState<Map<string, number>>(() => new Map());
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when threads come and go
  useEffect(() => {
    if (!editor) return;
    const measure = () => {
      if (editor.isDestroyed || !rail.current) return;
      const next = anchorsOf(editor, rail.current.getBoundingClientRect().top);
      setAnchors((prev) => (sameAnchors(prev, next) ? prev : next));
    };
    const select = () => {
      const { $from } = editor.state.selection;
      const marks = [...$from.marks(), ...(editor.state.doc.nodeAt($from.pos)?.marks ?? [])];
      const mark = marks.find((m) => m.type.name === "commentThread");
      if (mark) onSelectThread(mark.attrs.threadId as string);
    };
    measure();
    editor.on("update", measure);
    editor.on("selectionUpdate", select);
    const observer = new ResizeObserver(measure);
    observer.observe(editor.view.dom);
    if (rail.current?.parentElement) observer.observe(rail.current.parentElement);
    window.addEventListener("resize", measure);
    return () => {
      editor.off("update", measure);
      editor.off("selectionUpdate", select);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [editor, onSelectThread, threadCount, draftId, margin]);
  return { rail, anchors };
}

/** Card heights, for stacking them without overlap. `track` is the ref callback for a card. */
function useCardHeights() {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const cards = useMemo(
    () =>
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) =>
            setHeights((h) => {
              let changed = false;
              const next = { ...h };
              for (const e of entries) {
                const id = (e.target as HTMLElement).dataset.thread ?? "";
                const value = Math.round(e.contentRect.height);
                if (next[id] !== value) {
                  next[id] = value;
                  changed = true;
                }
              }
              return changed ? next : h;
            }),
          ),
    [],
  );
  useEffect(() => () => cards?.disconnect(), [cards]);
  const track = (el: HTMLElement | null) => {
    if (el) cards?.observe(el);
  };
  return { heights, track };
}

/**
 * Stack: each anchored card at its anchor, or just under the card above it. Loose threads go
 * after the anchored ones; in the margin they continue the stack. `bottom` is the stack's height.
 */
function stackCards(
  anchoredIds: string[],
  looseIds: string[],
  anchors: Map<string, number>,
  heights: Record<string, number>,
): { tops: Map<string, number>; bottom: number } {
  const tops = new Map<string, number>();
  const items = anchoredIds
    .map((id) => ({ id, desired: anchors.get(id) ?? 0 }))
    .sort((a, b) => a.desired - b.desired);
  let bottom = 0;
  for (const it of items) {
    const top = Math.max(it.desired, bottom);
    tops.set(it.id, top);
    bottom = top + (heights[it.id] ?? GUESS) + GAP;
  }
  for (const id of looseIds) {
    tops.set(id, bottom);
    bottom += (heights[id] ?? GUESS) + GAP;
  }
  return { tops, bottom };
}

/** Highlights for the threads shown, stronger for the active one. */
function highlightCss(threadIds: string[], active: string | null): string {
  const highlighted = threadIds.filter((id) => UUID.test(id));
  return [
    highlighted.length
      ? `${highlighted.map((id) => `.rich-text [data-comment-thread="${id}"]`).join(",")}{background-color:color-mix(in oklab,var(--color-amber-400) 28%,transparent);border-bottom:2px solid color-mix(in oklab,var(--color-amber-500) 70%,transparent)}`
      : "",
    active && UUID.test(active)
      ? `.rich-text [data-comment-thread="${active}"]{background-color:color-mix(in oklab,var(--color-amber-400) 55%,transparent)}`
      : "",
  ].join("");
}

export function CommentRail({
  workspaceId,
  documentId,
  viewerId,
  editor,
  draft,
  onDraftDone,
  margin,
}: {
  workspaceId: string;
  documentId: string;
  viewerId: string;
  editor: Editor | null;
  draft: CommentDraft | null;
  /** `saved` keeps the anchor; otherwise it's removed. */
  onDraftDone: (saved: boolean) => void;
  /** Cards beside their text (wide screens), or a plain list under the body. */
  margin: boolean;
}) {
  const threads = useDocumentCommentThreads(documentId);
  const [showResolved, setShowResolved] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const { rail, anchors } = useAnchorTops(editor, setActive, threads.length, draft?.id, margin);
  const { heights, track } = useCardHeights();

  const shown = threads.filter((t) => showResolved || !t.root.resolvedAt || t.root.id === active);
  const anchored = shown
    .filter((t) => anchors.has(t.root.id))
    .sort((a, b) => (anchors.get(a.root.id) ?? 0) - (anchors.get(b.root.id) ?? 0));
  const loose = shown.filter((t) => !anchors.has(t.root.id));
  const resolvedCount = threads.filter((t) => t.root.resolvedAt).length;
  const { tops, bottom } = stackCards(
    [...(draft ? [draft.id] : []), ...anchored.map((t) => t.root.id)],
    loose.map((t) => t.root.id),
    anchors,
    heights,
  );
  const style = highlightCss(
    [...shown.map((t) => t.root.id), ...(draft ? [draft.id] : [])],
    active,
  );

  const card = (t: CommentThread) => {
    const orphan = !anchors.has(t.root.id) && t.root.anchorText;
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: focusing a thread is also done from the text
      // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users reach the thread's own controls
      <div
        key={t.root.id}
        data-thread={t.root.id}
        ref={track}
        onClick={() => setActive(t.root.id)}
        className={cn(
          "rounded-lg transition-shadow",
          active === t.root.id && "ring-2 ring-amber-400/60",
          margin && "absolute inset-x-0",
        )}
        style={margin ? { top: tops.get(t.root.id) ?? 0 } : undefined}
      >
        {orphan && (
          <p className="mb-1 truncate px-1 text-[12px] text-muted-foreground">
            On deleted text: “{t.root.anchorText}”
          </p>
        )}
        <LazyCommentThread
          thread={t}
          workspaceId={workspaceId}
          documentId={documentId}
          viewerId={viewerId}
        />
      </div>
    );
  };

  const height = margin ? bottom : undefined;

  return (
    <section aria-label="Comments" className={cn(!margin && "mt-12 border-t pt-6")}>
      <style>{style}</style>
      <RailToolbar
        documentId={documentId}
        resolvedCount={resolvedCount}
        showResolved={showResolved}
        onShowResolved={setShowResolved}
        onWrite={() => setWriting(true)}
      />
      {writing && (
        <div className="mb-3">
          <LazyCommentComposer
            workspaceId={workspaceId}
            documentId={documentId}
            autofocus
            onSubmit={() => setWriting(false)}
            onCancel={() => setWriting(false)}
          />
        </div>
      )}
      <div
        ref={rail}
        className={cn(margin ? "relative" : "flex flex-col gap-3")}
        style={{ height }}
      >
        {draft && (
          <DraftCard
            draft={draft}
            workspaceId={workspaceId}
            documentId={documentId}
            track={track}
            top={margin ? (tops.get(draft.id) ?? 0) : undefined}
            onSaved={() => {
              setActive(draft.id);
              onDraftDone(true);
            }}
            onCancel={() => onDraftDone(false)}
          />
        )}
        {anchored.map(card)}
        {loose.map(card)}
        {!draft && shown.length === 0 && !writing && (
          <p className="text-[13px] text-muted-foreground">
            Select text and press the comment button to start a thread.
          </p>
        )}
      </div>
    </section>
  );
}

function RailToolbar({
  documentId,
  resolvedCount,
  showResolved,
  onShowResolved,
  onWrite,
}: {
  documentId: string;
  resolvedCount: number;
  showResolved: boolean;
  onShowResolved: (show: boolean) => void;
  onWrite: () => void;
}) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <h2 className="text-[13px] font-semibold">Comments</h2>
      {resolvedCount > 0 && (
        <div className="ml-auto flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Switch
            id={`resolved-${documentId}`}
            checked={showResolved}
            onCheckedChange={onShowResolved}
            size="sm"
          />
          <label htmlFor={`resolved-${documentId}`}>Show resolved</label>
        </div>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className={cn("size-6 text-muted-foreground", resolvedCount === 0 && "ml-auto")}
        aria-label="Comment on the document"
        onClick={onWrite}
      >
        <MessageSquarePlus className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}

/** The composer for a thread being started on the selected text. */
function DraftCard({
  draft,
  workspaceId,
  documentId,
  track,
  top,
  onSaved,
  onCancel,
}: {
  draft: CommentDraft;
  workspaceId: string;
  documentId: string;
  track: (el: HTMLElement | null) => void;
  /** Its place in the margin; undefined in the plain list. */
  top: number | undefined;
  onSaved: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      data-thread={draft.id}
      ref={track}
      className={cn(top !== undefined && "absolute inset-x-0")}
      style={top !== undefined ? { top } : undefined}
    >
      <p className="mb-1 truncate px-1 text-[12px] text-muted-foreground">“{draft.text}”</p>
      <LazyCommentComposer
        workspaceId={workspaceId}
        documentId={documentId}
        id={draft.id}
        anchorText={draft.text}
        autofocus
        onSubmit={onSaved}
        onCancel={onCancel}
      />
    </div>
  );
}
