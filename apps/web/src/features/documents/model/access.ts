/**
 * The browser's side of document access: the shared `documentAccess` rule, with the container's
 * visibility read from what's synced. A row in the replica means its container is visible.
 */
import {
  documentAccess,
  type SyncedDocument,
  type SyncedDocumentMember,
  type SyncedDocumentView,
} from "@clyra/domain";

type Role = "owner" | "admin" | "member" | "guest";

export function canEditDocument(input: {
  doc: SyncedDocument;
  root: SyncedDocument;
  viewerId: string;
  /** The workspace role, as the workspace record gives it. */
  role: string;
  members: readonly SyncedDocumentMember[];
  views: readonly SyncedDocumentView[];
  docs: readonly SyncedDocument[];
}): boolean {
  const { root, viewerId } = input;
  const role = input.role as Role;
  const memberRole =
    input.members.find((m) => m.documentId === root.id && m.principalId === viewerId)?.role ?? null;
  const treeIds = new Set(input.docs.filter((d) => d.rootId === root.id).map((d) => d.id));
  const openedByLink = input.views.some(
    (v) => v.userId === viewerId && v.viaLink && treeIds.has(v.documentId),
  );
  // Guests read projects but don't edit them; team and issue documents follow the team.
  const containerAccess =
    root.container === "project" && role === "guest"
      ? "view"
      : root.container === "initiative" && role === "guest"
        ? "none"
        : "edit";
  const access = documentAccess(root, viewerId, {
    role,
    memberRole,
    containerAccess,
    openedByLink,
  });
  return access === "edit" || access === "owner";
}

/** The first breadcrumb: where the tree lives. */
export function containerLabel(root: SyncedDocument, teamName?: string): string {
  switch (root.container) {
    case "personal":
      return "My documents";
    case "workspace":
      return "Workspace";
    case "team":
      return teamName ?? "Team";
    case "project":
      return "Project";
    case "initiative":
      return "Initiative";
    case "issue":
      return "Issue";
  }
}
