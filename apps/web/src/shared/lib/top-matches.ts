/**
 * Long pick lists (every issue in a workspace) are capped: cmdk renders every row it is given,
 * and thousands of rows with hover cards stall the popover. These pick the first matches for
 * the current search; typing narrows them, so nothing is out of reach.
 */

/** Every word of the query appears in the text, case-insensitive. */
export function matchesQuery(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = text.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * The first `limit` items whose text matches, plus how many matched in all. Items in `keep`
 * (the current selection) stay in the list whether or not they fit under the limit.
 */
export function topMatches<T>(
  items: readonly T[],
  textOf: (item: T) => string,
  query: string,
  limit: number,
  keep: (item: T) => boolean = () => false,
): { shown: T[]; total: number } {
  const shown: T[] = [];
  let total = 0;
  for (const item of items) {
    if (!matchesQuery(textOf(item), query)) continue;
    total++;
    if (shown.length < limit || keep(item)) shown.push(item);
  }
  return { shown, total };
}
