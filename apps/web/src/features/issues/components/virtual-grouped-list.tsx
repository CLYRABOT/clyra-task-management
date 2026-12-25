import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, type ReactNode, useCallback, useMemo, useRef } from "react";

/** One line of a virtualized list: a group header or a row. Sizes are fixed, so nothing is measured. */
export type VirtualListItem = {
  key: string;
  size: number;
  /** The top-level group the item belongs to; consecutive items of one group share a `<section>`. */
  section?: { key: string; label: string };
  /** A top-level group header, kept mounted while its group is on screen so it can stay sticky. */
  sticky?: boolean;
  render: () => ReactNode;
};

type Block =
  { type: "spacer"; key: string; height: number } | { type: "item"; item: VirtualListItem };

/**
 * A scroll container that renders only the items near the viewport, in normal flow between
 * spacers. Keeping flow layout (not absolute rows) lets each group stay a real `<section>` with
 * an accessible name, and lets a header's `position: sticky` work inside its section as before.
 */
export function VirtualGroupedList({
  items,
  className,
  testId,
}: {
  items: VirtualListItem[];
  className?: string;
  testId?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyIndexes = useMemo(
    () => items.flatMap((item, i) => (item.sticky ? [i] : [])),
    [items],
  );
  const rangeExtractor = useCallback(
    (range: Range) => {
      let active = -1;
      for (const i of stickyIndexes) {
        if (i > range.startIndex) break;
        active = i;
      }
      const indexes = defaultRangeExtractor(range);
      return active >= 0 && !indexes.includes(active) ? [active, ...indexes] : indexes;
    },
    [stickyIndexes],
  );
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => items[i]?.size ?? 40,
    getItemKey: (i) => items[i]?.key ?? i,
    overscan: 12,
    rangeExtractor,
  });
  const virtualItems = virtualizer.getVirtualItems();

  // Lay the visible items out in flow: a spacer fills each gap, and a gap inside a group goes
  // inside its section so the section (and its sticky header) spans the rows it holds.
  const sections: { key: string; label?: string; blocks: Block[] }[] = [];
  let cursor = 0;
  for (const v of virtualItems) {
    const item = items[v.index];
    if (!item) continue;
    const sectionKey = item.section?.key ?? "rows";
    const gap = v.start - cursor;
    let last = sections.at(-1);
    const same = last?.key === sectionKey;
    if (gap > 0) {
      const spacer: Block = { type: "spacer", key: `s-${v.index}`, height: gap };
      if (same && last) last.blocks.push(spacer);
      else sections.push({ key: `gap-${v.index}`, blocks: [spacer] });
    }
    if (!same || !last) {
      last = { key: sectionKey, label: item.section?.label, blocks: [] };
      sections.push(last);
    }
    last.blocks.push({ type: "item", item });
    cursor = v.end;
  }
  const tail = virtualizer.getTotalSize() - cursor;

  const renderBlocks = (blocks: Block[]) =>
    blocks.map((b) =>
      b.type === "spacer" ? (
        <div key={b.key} style={{ height: b.height }} />
      ) : (
        <Fragment key={b.item.key}>{b.item.render()}</Fragment>
      ),
    );

  return (
    <div ref={scrollRef} className={className} data-testid={testId}>
      {sections.map((s) =>
        s.label ? (
          <section key={s.key} aria-label={s.label}>
            {renderBlocks(s.blocks)}
          </section>
        ) : (
          <Fragment key={s.key}>{renderBlocks(s.blocks)}</Fragment>
        ),
      )}
      {tail > 0 && <div style={{ height: tail }} />}
    </div>
  );
}
