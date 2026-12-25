import type { WorkflowStateType } from "../issue/index.ts";
import type { ParsedSearch } from "./parse.ts";

/** What instant search needs to know about an issue (S2). */
export type SearchableIssue = {
  id: string;
  identifier: string;
  title: string;
  stateType: WorkflowStateType | null;
  archived?: boolean;
  updatedAt: string;
};

/** Open work first, then backlog, done, canceled, archived. */
export function stateGroupRank(type: WorkflowStateType | null, archived = false): number {
  if (archived) return 4;
  switch (type) {
    case "unstarted":
    case "started":
      return 0;
    case "triage":
    case "backlog":
    case null:
      return 1;
    case "completed":
      return 2;
    case "canceled":
      return 3;
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Score an issue against a parsed query, or null when it doesn't match. Terms match the start of
 * a title word (prefix) or, weaker, anywhere inside the title (partial word). Phrases must
 * appear verbatim. An identifier matches only its issue.
 */
export function scoreIssue(issue: SearchableIssue, q: ParsedSearch): number | null {
  const ids = q.ids.map((i) => i.identifier);
  const byId = ids.includes(issue.identifier.toUpperCase());
  const hasText = q.terms.length > 0 || q.phrases.length > 0;
  if (ids.length && !byId && !hasText) return null;
  if (!hasText) return byId ? 1000 : null;
  const title = issue.title.toLowerCase();
  const titleWords = words(issue.title);
  let score = byId ? 1000 : 0;
  for (const p of q.phrases) {
    if (!title.includes(p)) return null;
    score += 3;
  }
  for (const t of q.terms) {
    if (titleWords.includes(t)) score += 3;
    else if (titleWords.some((w) => w.startsWith(t))) score += 2;
    else if (title.includes(t) || issue.identifier.toLowerCase().startsWith(t)) score += 1;
    else return null;
  }
  return score;
}

/** Matching issues, best first: identifier hits, state group, text score, most recently updated. */
export function rankIssues<T extends SearchableIssue>(
  issues: T[],
  q: ParsedSearch,
  limit = 50,
): T[] {
  const hits: { issue: T; score: number; group: number }[] = [];
  for (const issue of issues) {
    const score = scoreIssue(issue, q);
    if (score !== null)
      hits.push({ issue, score, group: stateGroupRank(issue.stateType, issue.archived) });
  }
  hits.sort(
    (a, b) =>
      Number(b.score >= 1000) - Number(a.score >= 1000) ||
      a.group - b.group ||
      b.score - a.score ||
      b.issue.updatedAt.localeCompare(a.issue.updatedAt),
  );
  return hits.slice(0, limit).map((h) => h.issue);
}
