/**
 * Search query parsing (S1), shared by the instant local search and the server. Pure and total:
 * any string parses, so typing never breaks the search box.
 */

const STOP_WORDS = new Set(
  "a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with".split(
    " ",
  ),
);

/** `ENG-123` or the shorthand `eng123`: a team key (letters first) and an issue number. */
const IDENTIFIER = /^([a-z][a-z0-9]{0,9}?)-?(\d{1,9})$/i;

export type IssueRef = { key: string; number: number; identifier: string };

export type ParsedSearch = {
  /** Issue identifiers, normalised to `KEY-123`. */
  ids: IssueRef[];
  /** `"quoted"` text, matched as exact phrases. */
  phrases: string[];
  /** Remaining words, lowercased, stop words removed. */
  terms: string[];
  /** `@token` words, resolved by the UI into filter chips (team, person, status, label). */
  mentions: string[];
};

export function parseIdentifier(word: string): IssueRef | null {
  const m = IDENTIFIER.exec(word);
  if (!m) return null;
  const key = (m[1] ?? "").toUpperCase();
  const number = Number(m[2]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { key, number, identifier: `${key}-${number}` };
}

export function parseSearchQuery(text: string): ParsedSearch {
  const out: ParsedSearch = { ids: [], phrases: [], terms: [], mentions: [] };
  const input = typeof text === "string" ? text.slice(0, 500) : "";
  // Quoted phrases first; an unmatched quote counts as plain text.
  const rest = input.replace(/"([^"]*)"/g, (_, phrase: string) => {
    const p = phrase.trim().toLowerCase().replace(/\s+/g, " ");
    if (p && !out.phrases.includes(p)) out.phrases.push(p);
    return " ";
  });
  for (const raw of rest.split(/\s+/)) {
    const word = raw.replace(/^[^\p{L}\p{N}@#-]+|[^\p{L}\p{N}-]+$/gu, "");
    if (!word) continue;
    if (word.startsWith("@")) {
      const m = word.slice(1).toLowerCase();
      if (m && !out.mentions.includes(m)) out.mentions.push(m);
      continue;
    }
    const id = parseIdentifier(word);
    if (id) {
      if (!out.ids.some((x) => x.identifier === id.identifier)) out.ids.push(id);
      continue;
    }
    const term = word.toLowerCase().replace(/^[#-]+|-+$/g, "");
    if (term && !STOP_WORDS.has(term) && !out.terms.includes(term)) out.terms.push(term);
  }
  return out;
}

/** True when the query is nothing but one identifier (the exact-ID rule). */
export function isExactIdentifier(q: ParsedSearch): boolean {
  return q.ids.length === 1 && !q.terms.length && !q.phrases.length && !q.mentions.length;
}

export const isEmptySearch = (q: ParsedSearch) =>
  !q.ids.length && !q.terms.length && !q.phrases.length && !q.mentions.length;
