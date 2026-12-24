/**
 * Drag-to-reorder maths for favorites. Orders are floats; a dropped item takes a value between
 * its new neighbours, so nothing else has to be renumbered.
 */

export type Ordered = { id: string; sortOrder: number };

/** The sort order for an item dropped at `index` of `list` (the list without the dragged item). */
export function orderAt(list: readonly Ordered[], index: number): number {
  const prev = list[index - 1]?.sortOrder;
  const next = list[index]?.sortOrder;
  if (prev !== undefined && next !== undefined) return (prev + next) / 2;
  if (prev !== undefined) return prev + 1;
  if (next !== undefined) return next - 1;
  return 1;
}

/**
 * Where a drop lands relative to `targetId`: before it in the top half, after it otherwise.
 * Returns the index in `list` once the dragged item is taken out.
 */
export function dropIndex(
  list: readonly Ordered[],
  draggedId: string,
  targetId: string,
  after: boolean,
): number {
  const rest = list.filter((i) => i.id !== draggedId);
  const at = rest.findIndex((i) => i.id === targetId);
  if (at < 0) return rest.length;
  return after ? at + 1 : at;
}
