import type { SyncedIssue } from "@clyra/domain";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";

const GAP = 8;

/**
 * One board column's cards, in its own scroller, with only the cards near the viewport mounted.
 * Cards differ in height (title lines, chips), so each is measured once it renders.
 */
export function VirtualCards({
  issues,
  renderCard,
  footer,
}: {
  issues: SyncedIssue[];
  renderCard: (issue: SyncedIssue) => ReactNode;
  /** Rendered after the last card, inside the scroller (the column's add button). */
  footer?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The card being dragged stays mounted even when it scrolls out of view: unmounting the drag
  // source would drop its dragend and leave the board in a half-dragged state.
  const [dragging, setDragging] = useState<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const start = (e: DragEvent) => {
      const slot = (e.target as HTMLElement).closest<HTMLElement>("[data-issue-id]");
      if (slot?.dataset.issueId) setDragging(slot.dataset.issueId);
    };
    el.addEventListener("dragstart", start);
    return () => el.removeEventListener("dragstart", start);
  }, []);
  useEffect(() => {
    if (!dragging) return;
    const clear = () => setDragging(null);
    window.addEventListener("dragend", clear, true);
    window.addEventListener("drop", clear, true);
    return () => {
      window.removeEventListener("dragend", clear, true);
      window.removeEventListener("drop", clear, true);
    };
  }, [dragging]);

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const at = dragging ? issues.findIndex((i) => i.id === dragging) : -1;
      return at >= 0 && !indexes.includes(at) ? [...indexes, at].sort((a, b) => a - b) : indexes;
    },
    [dragging, issues],
  );
  const virtualizer = useVirtualizer({
    count: issues.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    getItemKey: (i) => issues[i]?.id ?? i,
    gap: GAP,
    overscan: 6,
    rangeExtractor,
  });

  return (
    <div ref={scrollRef} className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
      {issues.length > 0 && (
        <div className="relative w-full shrink-0" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((v) => {
            const issue = issues[v.index];
            if (!issue) return null;
            return (
              <div
                key={v.key}
                ref={virtualizer.measureElement}
                data-index={v.index}
                data-issue-id={issue.id}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${v.start}px)` }}
              >
                {renderCard(issue)}
              </div>
            );
          })}
        </div>
      )}
      {footer}
    </div>
  );
}

/**
 * Swimlanes in the board's scroller, in flow between two spacers, with only the lanes near the
 * viewport mounted. Lanes are measured, since a lane's height is its tallest cell.
 */
export function VirtualLanes<T extends { key: string }>({
  scrollRef,
  lanes,
  renderLane,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  lanes: T[];
  renderLane: (lane: T) => ReactNode;
}) {
  const virtualizer = useVirtualizer({
    count: lanes.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 240,
    getItemKey: (i) => lanes[i]?.key ?? i,
    overscan: 2,
  });
  const items = virtualizer.getVirtualItems();
  const before = items[0]?.start ?? 0;
  const after = virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0);
  return (
    <>
      {before > 0 && <div style={{ height: before }} />}
      {items.map((v) => {
        const lane = lanes[v.index];
        if (!lane) return null;
        return (
          <div
            key={v.key}
            ref={virtualizer.measureElement}
            data-index={v.index}
            className="w-max pb-3"
          >
            {renderLane(lane)}
          </div>
        );
      })}
      {after > 0 && <div style={{ height: after }} />}
    </>
  );
}
