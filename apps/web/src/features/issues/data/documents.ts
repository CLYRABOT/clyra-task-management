/** Documents (Batch 4): reads over the synced store and optimistic writes through the engine. */
import {
  type DocumentPlace,
  type DocumentTemplate,
  type DocumentVersion,
  newId,
  type SyncedDocument,
  type SyncedDocumentMember,
  type SyncedDocumentPin,
  type SyncedDocumentView,
} from "@clyra/domain";
import type { JSONContent } from "@clyra/richtext";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { api } from "#/shared/lib/api.ts";
import { issuesStore } from "./store.ts";
import { engineFor } from "./sync.ts";

type Draft = Record<string, unknown>;

const inWorkspace = <T extends { workspaceId: string }>(rows: T[], workspaceId: string) =>
  rows.filter((r) => r.workspaceId === workspaceId);

/** Live documents of the workspace (deleted ones leave the replica). */
export function useDocuments(workspaceId: string): SyncedDocument[] {
  const all = useSelector(issuesStore, (s) => s.documents);
  return useMemo(
    () => inWorkspace(all, workspaceId).filter((d) => !d.deletedAt),
    [all, workspaceId],
  );
}

export function useDocument(workspaceId: string, id: string | null): SyncedDocument | undefined {
  const docs = useDocuments(workspaceId);
  return useMemo(() => (id ? docs.find((d) => d.id === id) : undefined), [docs, id]);
}

export function useDocumentMembers(workspaceId: string): SyncedDocumentMember[] {
  const all = useSelector(issuesStore, (s) => s.documentMembers);
  return useMemo(() => inWorkspace(all, workspaceId), [all, workspaceId]);
}

export function useDocumentViews(workspaceId: string): SyncedDocumentView[] {
  const all = useSelector(issuesStore, (s) => s.documentViews);
  return useMemo(() => inWorkspace(all, workspaceId), [all, workspaceId]);
}

export function useDocumentPins(workspaceId: string): SyncedDocumentPin[] {
  const all = useSelector(issuesStore, (s) => s.documentPins);
  return useMemo(
    () => inWorkspace(all, workspaceId).sort((a, b) => a.sortOrder - b.sortOrder),
    [all, workspaceId],
  );
}

function placeColumns(place: DocumentPlace) {
  return {
    container: place.container,
    teamId: place.container === "team" ? place.teamId : null,
    projectId: place.container === "project" ? place.projectId : null,
    initiativeId: place.container === "initiative" ? place.initiativeId : null,
    issueId: place.container === "issue" ? place.issueId : null,
  };
}

/**
 * Create a document and return its id at once (the row is optimistic). A page copies its tree's
 * place; a top-level document goes to `place`, My documents by default.
 */
export function createDocument(
  workspaceId: string,
  input: {
    title?: string;
    parentId?: string | null;
    place?: DocumentPlace;
    /** Start from a template (DOC16): its body arrives with the server's first save. */
    template?: DocumentTemplate | null;
  } = {},
): { id: string; done: Promise<void> } {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  const viewerId = s.viewerId[workspaceId] ?? "";
  const id = newId();
  const parent = input.parentId ? s.documents.find((d) => d.id === input.parentId) : undefined;
  const root = parent ? s.documents.find((d) => d.id === parent.rootId) : undefined;
  const now = new Date().toISOString();
  const siblings = s.documents.filter(
    (d) => d.workspaceId === workspaceId && d.parentId === (parent?.id ?? null),
  );
  const row: SyncedDocument = {
    id,
    workspaceId,
    title: input.title ?? "",
    icon: input.template?.icon ?? null,
    parentId: parent?.id ?? null,
    rootId: root?.id ?? id,
    depth: parent ? parent.depth + 1 : 1,
    sortOrder: Math.max(0, ...siblings.map((d) => d.sortOrder)) + 1,
    ...(root
      ? {
          container: root.container,
          teamId: root.teamId,
          projectId: root.projectId,
          initiativeId: root.initiativeId,
          issueId: root.issueId,
        }
      : placeColumns(input.place ?? { container: "personal" })),
    ownerId: root?.ownerId ?? viewerId,
    linkAccess: "none",
    publicAccess: "none",
    creatorId: viewerId,
    lastEditedAt: null,
    lastEditedBy: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const data = {
    id,
    title: row.title,
    ...(parent ? { parentId: parent.id } : { place: input.place ?? { container: "personal" } }),
    ...(input.template && { templateId: input.template.id }),
  };
  const done = engine.mutate([{ op: "create", model: "document", data }], () => {
    engine.collections.document.insert(row);
  });
  return { id, done };
}

export function updateDocument(
  workspaceId: string,
  id: string,
  patch: { title?: string; icon?: string | null; sortOrder?: number },
): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "document", id, data: patch }], () => {
    engine.collections.document.update(id, (d: Draft) => {
      Object.assign(d, patch);
    });
  });
}

/** The page and everything under it. */
function subtreeIds(workspaceId: string, id: string): string[] {
  const docs = issuesStore.state.documents.filter((d) => d.workspaceId === workspaceId);
  const out = [id];
  for (let i = 0; i < out.length; i++)
    for (const d of docs) if (d.parentId === out[i]) out.push(d.id);
  return out;
}

export function deleteDocument(workspaceId: string, id: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const ids = subtreeIds(workspaceId, id).filter((d) => engine.collections.document.has(d));
  return engine.mutate([{ op: "delete", model: "document", id }], () => {
    for (const d of ids) engine.collections.document.delete(d);
  });
}

/** Move under another page, or (parentId null) to the top level of `place`. */
export function moveDocument(
  workspaceId: string,
  id: string,
  to: { parentId: string; sortOrder?: number } | { parentId: null; place?: DocumentPlace },
): Promise<void> {
  // The server rewrites the subtree's root, depth and access; its I/D actions bring it back.
  return engineFor(workspaceId).mutate([{ op: "move", model: "document", id, data: to }], () => {});
}

export function duplicateDocument(workspaceId: string, id: string): string {
  const copy = newId();
  void engineFor(workspaceId).mutate(
    [{ op: "duplicate", model: "document", id, data: { id: copy } }],
    () => {},
  );
  return copy;
}

export function restoreDocument(workspaceId: string, id: string): Promise<void> {
  return engineFor(workspaceId).mutate([{ op: "restore", model: "document", id }], () => {});
}

export function pinDocument(workspaceId: string, documentId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const s = issuesStore.state;
  const id = newId();
  const mine = s.documentPins.filter((p) => p.workspaceId === workspaceId);
  const row: SyncedDocumentPin = {
    id,
    workspaceId,
    userId: s.viewerId[workspaceId] ?? "",
    documentId,
    sortOrder: Math.max(0, ...mine.map((p) => p.sortOrder)) + 1,
  };
  return engine.mutate([{ op: "pin", model: "document", id: documentId, data: { id } }], () => {
    engine.collections.document_pin.insert(row);
  });
}

export function unpinDocument(workspaceId: string, documentId: string): Promise<void> {
  const engine = engineFor(workspaceId);
  const pins = issuesStore.state.documentPins.filter(
    (p) => p.workspaceId === workspaceId && p.documentId === documentId,
  );
  return engine.mutate([{ op: "unpin", model: "document", id: documentId }], () => {
    for (const p of pins) engine.collections.document_pin.delete(p.id);
  });
}

/** Reorder a pin in the viewer's Pinned list. */
export function moveDocumentPin(workspaceId: string, id: string, sortOrder: number): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "update", model: "document_pin", id, data: { sortOrder } }], () => {
    engine.collections.document_pin.update(id, (d: Draft) => {
      d.sortOrder = sortOrder;
    });
  });
}

const lastViewSent = new Map<string, number>();
const VIEW_EVERY_MS = 60_000;

/** Note that the viewer opened a document, at most once a minute per document (DOC10). */
export function recordDocumentView(workspaceId: string, id: string, viaLink = false): void {
  const now = Date.now();
  if (!viaLink && now - (lastViewSent.get(id) ?? 0) < VIEW_EVERY_MS) return;
  lastViewSent.set(id, now);
  void engineFor(workspaceId)
    .mutate([{ op: "view", model: "document", id, data: { viaLink } }], () => {})
    .catch(() => lastViewSent.delete(id));
}

/** Recently deleted documents (the dialog on the Documents page). */
export async function fetchDeletedDocuments(workspaceId: string): Promise<SyncedDocument[]> {
  const res = await api<{ documents: SyncedDocument[] }>(
    `/api/v1/workspaces/${workspaceId}/documents?deleted=1`,
  );
  return res.documents;
}

/** The document id behind a URL slug, and whether it's being opened by link (D28). */
export function resolveDocumentLink(
  workspaceId: string,
  slugId: string,
): Promise<{ id: string; viaLink: boolean }> {
  return api(`/api/v1/workspaces/${workspaceId}/documents/resolve/${slugId}`);
}

/** The stored markdown copy of a document's body (Copy as Markdown). */
export async function fetchDocumentMarkdown(workspaceId: string, id: string): Promise<string> {
  const res = await api<{ contentMd: string }>(`/api/v1/workspaces/${workspaceId}/documents/${id}`);
  return res.contentMd;
}

/** Add someone to a tree, change their role, or (null) remove them; the server confirms the row. */
export function shareDocument(
  workspaceId: string,
  id: string,
  principalId: string,
  role: "editor" | "viewer" | null,
): Promise<void> {
  const engine = engineFor(workspaceId);
  const existing = issuesStore.state.documentMembers.filter(
    (m) => m.documentId === id && m.principalId === principalId,
  );
  return engine.mutate(
    [{ op: "share", model: "document", id, data: { principalId, role } }],
    () => {
      for (const m of existing) {
        if (role === null) engine.collections.document_member.delete(m.id);
        else
          engine.collections.document_member.update(m.id, (d: Draft) => {
            d.role = role;
          });
      }
    },
  );
}

/** "Anyone in the workspace with the link": none, view or edit. */
export function setDocumentLinkAccess(
  workspaceId: string,
  id: string,
  linkAccess: "none" | "view" | "edit",
): Promise<void> {
  const engine = engineFor(workspaceId);
  return engine.mutate([{ op: "linkAccess", model: "document", id, data: { linkAccess } }], () => {
    engine.collections.document.update(id, (d: Draft) => {
      d.linkAccess = linkAccess;
    });
  });
}

/** People following a document (the bell lists them; rows are personal, so this is a read). */
export async function fetchDocumentSubscribers(workspaceId: string, id: string): Promise<string[]> {
  const res = await api<{ userIds: string[] }>(
    `/api/v1/workspaces/${workspaceId}/documents/${id}/subscribers`,
  );
  return res.userIds;
}

/** Subscribe or unsubscribe yourself or a teammate. */
export function setDocumentSubscriber(
  workspaceId: string,
  id: string,
  userId: string,
  subscribed: boolean,
): Promise<void> {
  return engineFor(workspaceId).mutate(
    [{ op: "subscriber", model: "document", id, data: { userId, subscribed } }],
    () => {},
  );
}

/** Templates the viewer can use (DOC16). They aren't synced, so this is a query. */
export const documentTemplatesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["documents", workspaceId, "templates"],
    staleTime: 60_000,
    queryFn: async () =>
      (
        await api<{ templates: DocumentTemplate[] }>(
          `/api/v1/workspaces/${workspaceId}/document-templates`,
        )
      ).templates,
  });

/** The workspace's templates and the given teams', for a picker. */
export function useDocumentTemplates(workspaceId: string, teamIds: string[] = []) {
  const { data = [] } = useQuery(documentTemplatesQuery(workspaceId));
  // Callers pass a fresh array each render; the ids as a string keep the memo stable.
  const key = teamIds.join(",");
  return useMemo(() => {
    const teams = new Set(key.split(","));
    return data.filter((t) => t.teamId === null || teams.has(t.teamId));
  }, [data, key]);
}

export async function saveDocumentTemplate(
  workspaceId: string,
  template: Pick<DocumentTemplate, "name" | "icon" | "body"> & {
    id?: string;
    teamId: string | null;
  },
): Promise<DocumentTemplate> {
  const res = template.id
    ? await api<{ template: DocumentTemplate }>(
        `/api/v1/workspaces/${workspaceId}/document-templates/${template.id}`,
        {
          method: "PATCH",
          body: { name: template.name, icon: template.icon, body: template.body },
        },
      )
    : await api<{ template: DocumentTemplate }>(
        `/api/v1/workspaces/${workspaceId}/document-templates`,
        { method: "POST", body: { ...template, id: newId() } },
      );
  return res.template;
}

/** A document's saved versions, newest first (DOC18). REST only: history isn't synced. */
export const documentVersionsQuery = (workspaceId: string, documentId: string) =>
  queryOptions({
    queryKey: ["documents", workspaceId, documentId, "versions"],
    staleTime: 0,
    queryFn: async () =>
      (
        await api<{ versions: DocumentVersion[] }>(
          `/api/v1/workspaces/${workspaceId}/documents/${documentId}/versions`,
        )
      ).versions,
  });

export type DocumentVersionBody = DocumentVersion & { body: JSONContent };

export const documentVersionQuery = (workspaceId: string, documentId: string, versionId: string) =>
  queryOptions({
    queryKey: ["documents", workspaceId, documentId, "versions", versionId],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () =>
      (
        await api<{ version: DocumentVersionBody }>(
          `/api/v1/workspaces/${workspaceId}/documents/${documentId}/versions/${versionId}`,
        )
      ).version,
  });

/** Publish a tree to the web (DOC21); the change itself arrives through sync. */
export async function publishDocument(workspaceId: string, documentId: string): Promise<void> {
  await api(`/api/v1/workspaces/${workspaceId}/documents/${documentId}/publish`, {
    method: "POST",
  });
}

export async function unpublishDocument(workspaceId: string, documentId: string): Promise<void> {
  await api(`/api/v1/workspaces/${workspaceId}/documents/${documentId}/publish`, {
    method: "DELETE",
  });
}

/** Keeps the current body as a version server-side and returns the old body to apply. */
export async function restoreDocumentVersion(
  workspaceId: string,
  documentId: string,
  versionId: string,
): Promise<JSONContent> {
  const res = await api<{ body: JSONContent }>(
    `/api/v1/workspaces/${workspaceId}/documents/${documentId}/versions/${versionId}/restore`,
    { method: "POST" },
  );
  return res.body;
}

export async function deleteDocumentTemplate(workspaceId: string, id: string): Promise<void> {
  await api(`/api/v1/workspaces/${workspaceId}/document-templates/${id}`, { method: "DELETE" });
}
