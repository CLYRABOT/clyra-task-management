/** Counts for the view details panel: how many items have each value of a property. */

export type CountRow = { value: string; label: string; count: number };

/**
 * Items per value of `keysOf` (an item may have several, or none: `none`), most first, with
 * "none" last. `labelOf` names a value; values it can't name are dropped (hidden rows).
 */
export function countBy<T>(
  items: readonly T[],
  keysOf: (item: T) => readonly string[],
  labelOf: (value: string) => string | undefined,
  none: string,
): CountRow[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const keys = keysOf(item);
    for (const k of keys.length ? keys : ["none"]) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const rows: CountRow[] = [];
  for (const [value, count] of counts) {
    const label = value === "none" ? none : labelOf(value);
    if (label !== undefined) rows.push({ value, label, count });
  }
  return rows.sort(
    (a, b) =>
      Number(a.value === "none") - Number(b.value === "none") ||
      b.count - a.count ||
      a.label.localeCompare(b.label),
  );
}
