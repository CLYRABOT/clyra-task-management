import type { SyncedDocument } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import {
  ancestorTitles,
  buildTrees,
  EMPTY_DOCUMENT_FILTER,
  filterTrees,
  flattenTrees,
  matchesFilter,
  recentDocuments,
  type TabContext,
  tabRoots,
  toggleFilter,
} from "../../model/rows.ts";

const me = "u-me";
const other = "u-other";
let n = 0;
function doc(p: Partial<SyncedDocument> & { id: string }): SyncedDocument {
  n++;
  return {
    workspaceId: "ws",
    title: p.id,
    icon: null,
    parentId: null,
    rootId: p.rootId ?? p.id,
    depth: 1,
    sortOrder: n,
    container: "personal",
    teamId: null,
    projectId: null,
    initiativeId: null,
    issueId: null,
    ownerId: me,
    linkAccess: "none",
    publicAccess: "none",
    creatorId: me,
    lastEditedAt: null,
    lastEditedBy: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...p,
  };
}

const notes = doc({ id: "notes" });
const page = doc({ id: "page", parentId: "notes", rootId: "notes", depth: 2, creatorId: other });
const deep = doc({ id: "deep", parentId: "page", rootId: "notes", depth: 3 });
const handbook = doc({ id: "handbook", container: "workspace", ownerId: other });
const theirs = doc({ id: "theirs", ownerId: other });
const linked = doc({ id: "linked", ownerId: other });
const docs = [notes, page, deep, handbook, theirs, linked];

const ctx: TabContext = {
  viewerId: me,
  docs,
  members: [{ id: "m", workspaceId: "ws", documentId: "theirs", principalId: me, role: "editor" }],
  views: [
    {
      id: "v1",
      workspaceId: "ws",
      userId: me,
      documentId: "page",
      viewedAt: "2026-02-01",
      viaLink: false,
    },
    {
      id: "v2",
      workspaceId: "ws",
      userId: me,
      documentId: "linked",
      viewedAt: "2026-03-01",
      viaLink: true,
    },
    {
      id: "v3",
      workspaceId: "ws",
      userId: other,
      documentId: "notes",
      viewedAt: "2026-04-01",
      viaLink: false,
    },
  ],
  showViewed: false,
};

describe("documents page model", () => {
  it("splits trees into tabs", () => {
    expect(tabRoots("mine", ctx).map((d) => d.id)).toEqual(["notes"]);
    expect(tabRoots("workspace", ctx).map((d) => d.id)).toEqual(["handbook"]);
    expect(tabRoots("shared", ctx).map((d) => d.id)).toEqual(["theirs", "linked"]);
    expect(recentDocuments(ctx).map((d) => d.id)).toEqual(["linked", "page"]);
  });

  it("builds, filters and flattens trees", () => {
    const trees = buildTrees([notes], docs);
    expect(flattenTrees(trees, new Set()).map((r) => r.doc.id)).toEqual(["notes"]);
    expect(flattenTrees(trees, new Set(["notes", "page"])).map((r) => [r.doc.id, r.depth])).toEqual(
      [
        ["notes", 0],
        ["page", 1],
        ["deep", 2],
      ],
    );
    const byOther = toggleFilter(EMPTY_DOCUMENT_FILTER, "creatorIds", other);
    const pred = (d: SyncedDocument) => matchesFilter(d, byOther);
    const kept = filterTrees(trees, pred, true);
    expect(kept.map((t) => [t.doc.id, t.matches])).toEqual([["notes", false]]);
    expect(filterTrees(trees, pred, false).map((t) => t.doc.id)).toEqual(["page"]);
  });

  it("names a page's ancestors", () => {
    expect(ancestorTitles(deep, docs)).toEqual(["notes", "page"]);
  });
});
