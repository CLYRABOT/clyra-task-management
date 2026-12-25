/**
 * What the Documents page lists: which trees each tab holds, the tree itself, the local filter
 * and the rows it flattens to. Pure, so it's tested without the store.
 */
import type {
  DocumentContainer,
  SyncedDocument,
  SyncedDocumentMember,
  SyncedDocumentView,
} from "@clyra/domain";

export const DOCUMENT_TABS = [
  { id: "recent", label: "Recent" },
  { id: "mine", label: "My documents" },
  { id: "shared", label: "Shared with me" },
  { id: "workspace", label: "Workspace" },
] as const;
export type DocumentTab = (typeof DOCUMENT_TABS)[number]["id"];

export type DocumentFilter = {
  teamIds: ReadonlySet<string>;
  creatorIds: ReadonlySet<string>;
  ownerIds: ReadonlySet<string>;
  containers: ReadonlySet<DocumentContainer>;
};
export const EMPTY_DOCUMENT_FILTER: DocumentFilter = {
  teamIds: new Set(),
  creatorIds: new Set(),
  ownerIds: new Set(),
  containers: new Set(),
};
export type FilterKey = keyof DocumentFilter;

export function toggleFilter<K extends FilterKey>(
  f: DocumentFilter,
  key: K,
  value: string,
): DocumentFilter {
  const next = new Set(f[key] as ReadonlySet<string>);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return { ...f, [key]: next };
}

export const filterCount = (f: DocumentFilter) =>
  f.teamIds.size + f.creatorIds.size + f.ownerIds.size + f.containers.size;

export function matchesFilter(doc: SyncedDocument, f: DocumentFilter): boolean {
  if (f.teamIds.size && !(doc.teamId && f.teamIds.has(doc.teamId))) return false;
  if (f.creatorIds.size && !(doc.creatorId && f.creatorIds.has(doc.creatorId))) return false;
  if (f.ownerIds.size && !f.ownerIds.has(doc.ownerId)) return false;
  if (f.containers.size && !f.containers.has(doc.container)) return false;
  return true;
}

export type TabContext = {
  viewerId: string;
  docs: readonly SyncedDocument[];
  members: readonly SyncedDocumentMember[];
  views: readonly SyncedDocumentView[];
  /** Display option: count documents the viewer only opened (by link) as shared with them. */
  showViewed: boolean;
};

/** Roots of the trees a tab shows (Recent is flat; see `recentDocuments`). */
export function tabRoots(tab: Exclude<DocumentTab, "recent">, ctx: TabContext): SyncedDocument[] {
  const roots = ctx.docs.filter((d) => d.parentId === null);
  if (tab === "mine")
    return roots.filter((d) => d.container === "personal" && d.ownerId === ctx.viewerId);
  if (tab === "workspace") return roots.filter((d) => d.container === "workspace");
  const sharedWithMe = new Set(
    ctx.members.filter((m) => m.principalId === ctx.viewerId).map((m) => m.documentId),
  );
  const byId = new Map(ctx.docs.map((d) => [d.id, d]));
  const viewed = new Set(
    ctx.views
      .filter((v) => v.userId === ctx.viewerId && (ctx.showViewed || v.viaLink))
      .map((v) => byId.get(v.documentId)?.rootId)
      .filter((id): id is string => !!id),
  );
  return roots.filter(
    (d) =>
      d.ownerId !== ctx.viewerId &&
      d.container === "personal" &&
      (sharedWithMe.has(d.id) || viewed.has(d.id)),
  );
}

/** Documents the viewer opened, most recent first. */
export function recentDocuments(ctx: TabContext): SyncedDocument[] {
  const byId = new Map(ctx.docs.map((d) => [d.id, d]));
  return ctx.views
    .filter((v) => v.userId === ctx.viewerId)
    .sort((a, b) => b.viewedAt.localeCompare(a.viewedAt))
    .map((v) => byId.get(v.documentId))
    .filter((d): d is SyncedDocument => !!d);
}

export type DocNode = { doc: SyncedDocument; children: DocNode[]; matches: boolean };

const bySort = (a: SyncedDocument, b: SyncedDocument) =>
  a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);

/** The trees under `roots`, children in sort order. */
export function buildTrees(
  roots: readonly SyncedDocument[],
  docs: readonly SyncedDocument[],
): DocNode[] {
  const children = new Map<string, SyncedDocument[]>();
  for (const d of docs)
    if (d.parentId) children.set(d.parentId, [...(children.get(d.parentId) ?? []), d]);
  const node = (doc: SyncedDocument): DocNode => ({
    doc,
    matches: true,
    children: (children.get(doc.id) ?? []).sort(bySort).map(node),
  });
  return [...roots].sort(bySort).map(node);
}

/**
 * Keep what matches. A parent that doesn't match but has matching pages stays (dimmed) when
 * `keepParents` is on; otherwise its matching pages move up in its place.
 */
export function filterTrees(
  nodes: readonly DocNode[],
  pred: (d: SyncedDocument) => boolean,
  keepParents: boolean,
): DocNode[] {
  return nodes.flatMap((n) => {
    const kids = filterTrees(n.children, pred, keepParents);
    if (pred(n.doc)) return [{ ...n, children: kids, matches: true }];
    if (kids.length === 0) return [];
    return keepParents ? [{ ...n, children: kids, matches: false }] : kids;
  });
}

export type DocRow = {
  doc: SyncedDocument;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  matches: boolean;
};

/** Visible rows: a parent's pages show while it's expanded. */
export function flattenTrees(
  nodes: readonly DocNode[],
  expanded: ReadonlySet<string>,
  depth = 0,
): DocRow[] {
  return nodes.flatMap((n) => {
    const open = expanded.has(n.doc.id);
    const row: DocRow = {
      doc: n.doc,
      depth,
      hasChildren: n.children.length > 0,
      expanded: open,
      matches: n.matches,
    };
    return open ? [row, ...flattenTrees(n.children, expanded, depth + 1)] : [row];
  });
}

/** Titles of a page's ancestors, top first ("Untitled" for empty ones). */
export function ancestorTitles(doc: SyncedDocument, docs: readonly SyncedDocument[]): string[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const out: string[] = [];
  let at = doc.parentId ? byId.get(doc.parentId) : undefined;
  while (at && out.length < 5) {
    out.unshift(at.title || "Untitled");
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return out;
}
