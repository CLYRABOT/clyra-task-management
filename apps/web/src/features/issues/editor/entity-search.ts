/**
 * What the `@` picker and pasted links can point at besides people and documents: issues,
 * projects, initiatives and teams. Pure, so the ranking and the URL shapes are testable.
 */
import type { SyncedIssue, SyncedTeam } from "@clyra/domain";

export type EntityKind = "issue" | "project" | "initiative";

const rankName = (name: string, q: string) => {
  const n = name.toLowerCase();
  if (n.startsWith(q)) return 0;
  if (n.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  return n.includes(q) ? 2 : -1;
};

/** Items whose name contains the query, best match first; an empty query keeps the given order. */
export function searchByName<T extends { name: string }>(items: T[], query: string, limit: number) {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, limit);
  return items
    .map((item) => ({ item, rank: rankName(item.name, q) }))
    .filter((r) => r.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((r) => r.item);
}

/** `ENG-12`, or null when the team isn't known. */
export function identifierOf(issue: SyncedIssue, teamsById: Map<string, SyncedTeam>) {
  const team = teamsById.get(issue.teamId);
  return team ? `${team.key}-${issue.number}` : null;
}

/**
 * Issues by identifier (`eng-1` matches ENG-1, ENG-12…) or title words. Identifier matches come
 * first, lowest number first; then title matches, most recently updated first.
 */
export function searchIssues(
  issues: SyncedIssue[],
  teamsById: Map<string, SyncedTeam>,
  query: string,
  limit: number,
): { issue: SyncedIssue; identifier: string }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byId: { issue: SyncedIssue; identifier: string }[] = [];
  const byTitle: { issue: SyncedIssue; identifier: string; rank: number }[] = [];
  for (const issue of issues) {
    const identifier = identifierOf(issue, teamsById);
    if (!identifier) continue;
    if (identifier.toLowerCase().startsWith(q)) byId.push({ issue, identifier });
    else {
      const rank = rankName(issue.title, q);
      if (rank >= 0) byTitle.push({ issue, identifier, rank });
    }
  }
  byId.sort(
    (a, b) => a.issue.teamId.localeCompare(b.issue.teamId) || a.issue.number - b.issue.number,
  );
  byTitle.sort((a, b) => a.rank - b.rank || b.issue.updatedAt.localeCompare(a.issue.updatedAt));
  return [...byId, ...byTitle].slice(0, limit);
}

/** Does the query read like an issue identifier of one of these teams (`eng`, `eng-`, `eng-4`)? */
export function looksLikeIdentifier(query: string, teams: SyncedTeam[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const [key = "", rest] = q.split("-");
  return teams.some((t) =>
    rest === undefined ? t.key.toLowerCase().startsWith(key) : t.key.toLowerCase() === key,
  );
}

export type AppLink =
  | { kind: "document"; shortId: string }
  | { kind: "issue"; identifier: string }
  | { kind: "project"; id: string }
  | { kind: "initiative"; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A link into this workspace, from its URL: same origin (or a bare path) and the workspace's own
 * key. Anything else is an ordinary link.
 */
export function parseAppLink(href: string, origin: string, workspaceKey: string): AppLink | null {
  let url: URL;
  try {
    url = new URL(href.trim(), origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  let parts: string[];
  try {
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [key, kind, id] = parts;
  if (key !== workspaceKey || !kind || !id) return null;
  if (kind === "document") {
    const shortId = id.slice(id.lastIndexOf("-") + 1).toLowerCase();
    return /^[0-9a-f]{12}$/.test(shortId) ? { kind, shortId } : null;
  }
  if (kind === "issue")
    return /^[A-Za-z0-9]+-\d+$/.test(id) ? { kind, identifier: id.toUpperCase() } : null;
  if ((kind === "project" || kind === "initiative") && UUID.test(id)) return { kind, id };
  return null;
}
