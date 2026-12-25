import type { JSONContent } from "@clyra/richtext";

/**
 * Block-level comparison for version history (DOC18). Blocks are compared as JSON with
 * collaboration-only marks (comment anchors) left out, then matched with a longest common
 * subsequence: a version's block that has no partner in the current body is what changed.
 */
const IGNORED_MARKS = new Set(["commentThread", "highlight"]);

function clean(node: JSONContent): JSONContent {
  const out: JSONContent = { type: node.type };
  if (node.attrs) out.attrs = node.attrs;
  if (node.text !== undefined) out.text = node.text;
  const marks = node.marks?.filter((m) => !IGNORED_MARKS.has(m.type));
  if (marks?.length) out.marks = marks;
  if (node.content) out.content = node.content.map(clean);
  return out;
}

const keyOf = (node: JSONContent) => JSON.stringify(clean(node));

/** For each block of `older`, whether the same block is kept in `newer`. */
export function keptBlocks(older: JSONContent, newer: JSONContent): boolean[] {
  const a = (older.content ?? []).map(keyOf);
  const b = (newer.content ?? []).map(keyOf);
  // Flat (a.length + 1) × (b.length + 1) table of LCS lengths of the suffixes.
  const w = b.length + 1;
  const table = new Uint32Array((a.length + 1) * w);
  const at = (i: number, j: number) => table[i * w + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * w + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const kept = new Array<boolean>(a.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      kept[i] = true;
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return kept;
}

function mark(node: JSONContent): JSONContent {
  if (node.type === "text")
    return { ...node, marks: [...(node.marks ?? []), { type: "highlight" }] };
  return node.content ? { ...node, content: node.content.map(mark) } : node;
}

/**
 * The version's body with the blocks that differ from the current body highlighted, plus how
 * many current blocks the version doesn't have (added since, so not visible in it).
 */
export function highlightChanges(
  version: JSONContent,
  current: JSONContent,
): { doc: JSONContent; changed: number; addedSince: number } {
  const kept = keptBlocks(version, current);
  const keptLater = keptBlocks(current, version);
  const content = (version.content ?? []).map((n, i) => (kept[i] ? n : mark(n)));
  return {
    doc: { ...version, content },
    changed: kept.filter((k) => !k).length,
    addedSince: keptLater.filter((k) => !k).length,
  };
}
