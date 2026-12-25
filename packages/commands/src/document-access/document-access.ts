/**
 * Who may read and edit documents, and which sync groups their rows go to (Batch 4 DOC4, D24).
 * Access is decided on the root of a tree with the shared `documentAccess` rule; this module
 * supplies the server-side facts it needs: the container's visibility, direct membership and
 * whether the viewer has opened the tree by link.
 */
import { schema } from "@clyra/db";
import { type DocumentAccess, documentAccess } from "@clyra/domain";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedComment,
  toSyncedCommentReaction,
  toSyncedDocument,
  toSyncedDocumentMember,
} from "../shared/models.ts";
import { type Actor, can } from "../shared/policy.ts";
import { groups, type PendingAction } from "../shared/sync.ts";

type Db = Tx | CommandContext["db"];
export type DocumentRow = typeof schema.document.$inferSelect;
type ContainerAccess = "edit" | "view" | "none";

/** A page and the root its access comes from (the same row for a root). */
export async function loadDocument(
  db: Db,
  workspaceId: string,
  id: string,
  opts: { withDeleted?: boolean } = {},
): Promise<{ doc: DocumentRow; root: DocumentRow } | null> {
  const [doc] = await db
    .select()
    .from(schema.document)
    .where(and(eq(schema.document.id, id), eq(schema.document.workspaceId, workspaceId)));
  if (!doc || (doc.deletedAt && !opts.withDeleted)) return null;
  if (doc.rootId === doc.id) return { doc, root: doc };
  const [root] = await db.select().from(schema.document).where(eq(schema.document.id, doc.rootId));
  return root ? { doc, root } : null;
}

/** What the root's container gives this actor (unused for personal and workspace roots). */
export async function containerAccess(
  db: Db,
  actor: Actor,
  root: DocumentRow,
): Promise<ContainerAccess> {
  switch (root.container) {
    case "team":
      return teamAccess(actor, root.teamId);
    case "issue": {
      if (!root.issueId) return "none";
      const [issue] = await db
        .select({ teamId: schema.issue.teamId })
        .from(schema.issue)
        .where(and(eq(schema.issue.id, root.issueId), isNull(schema.issue.deletedAt)));
      return issue ? teamAccess(actor, issue.teamId) : "none";
    }
    case "project": {
      if (!root.projectId) return "none";
      const teamIds = (await projectTeamIds(db, [root.projectId])).get(root.projectId) ?? [];
      return projectAccess(actor, teamIds);
    }
    case "initiative":
      return initiativeAccess(actor);
    default:
      return "none";
  }
}

function teamAccess(actor: Actor, teamId: string | null): ContainerAccess {
  if (!teamId || !can(actor, "issue.read", { teamId })) return "none";
  return can(actor, "issue.write", { teamId }) ? "edit" : "view";
}

function projectAccess(actor: Actor, teamIds: string[]): ContainerAccess {
  if (!can(actor, "project.read", { teamIds })) return "none";
  return can(actor, "project.write", { teamIds }) ? "edit" : "view";
}

function initiativeAccess(actor: Actor): ContainerAccess {
  if (!can(actor, "initiative.read")) return "none";
  return can(actor, "initiative.write") ? "edit" : "view";
}

async function projectTeamIds(db: Db, projectIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (projectIds.length === 0) return out;
  const rows = await db
    .select({ projectId: schema.projectTeam.projectId, teamId: schema.projectTeam.teamId })
    .from(schema.projectTeam)
    .where(inArray(schema.projectTeam.projectId, projectIds));
  for (const r of rows) out.set(r.projectId, [...(out.get(r.projectId) ?? []), r.teamId]);
  return out;
}

/** The team whose link policy governs a tree (DOC12): team documents and issue documents. */
async function policyTeamId(db: Db, root: DocumentRow): Promise<string | null> {
  if (root.container === "team") return root.teamId;
  if (root.container !== "issue" || !root.issueId) return null;
  const [issue] = await db
    .select({ teamId: schema.issue.teamId })
    .from(schema.issue)
    .where(eq(schema.issue.id, root.issueId));
  return issue?.teamId ?? null;
}

/**
 * Link access as it works right now: `none` when the team turned off sharing its documents by link
 * (DOC12). The stored value is kept, so turning sharing back on restores it.
 */
export async function effectiveLinkAccess(
  db: Db,
  root: DocumentRow,
): Promise<DocumentRow["linkAccess"]> {
  if (root.linkAccess === "none") return "none";
  const teamId = await policyTeamId(db, root);
  if (!teamId) return root.linkAccess;
  const [team] = await db
    .select({ on: schema.team.docLinkSharing })
    .from(schema.team)
    .where(eq(schema.team.id, teamId));
  return team && !team.on ? "none" : root.linkAccess;
}

/** The team's link rules for a tree, or null outside team and issue documents. */
export async function teamLinkRules(
  db: Db,
  root: DocumentRow,
): Promise<{ teamId: string; on: boolean; sharers: "owners" | "members" } | null> {
  const teamId = await policyTeamId(db, root);
  if (!teamId) return null;
  const [team] = await db
    .select({ on: schema.team.docLinkSharing, sharers: schema.team.docLinkSharers })
    .from(schema.team)
    .where(eq(schema.team.id, teamId));
  return team ? { teamId, ...team } : null;
}

/** The actor's access to a tree, from its root. */
export async function documentAccessOf(
  db: Db,
  actor: Actor,
  root: DocumentRow,
): Promise<DocumentAccess> {
  const [member] = await db
    .select({ role: schema.documentMember.role })
    .from(schema.documentMember)
    .where(
      and(
        eq(schema.documentMember.documentId, root.id),
        eq(schema.documentMember.principalId, actor.principalId),
      ),
    );
  const linkAccess = await effectiveLinkAccess(db, root);
  const openedByLink =
    linkAccess !== "none" && (await linkViewers(db, root.id)).includes(actor.principalId);
  return documentAccess({ ...root, linkAccess }, actor.principalId, {
    role: actor.role,
    memberRole: member?.role ?? null,
    containerAccess: await containerAccess(db, actor, root),
    openedByLink,
  });
}

const RANK: Record<DocumentAccess, number> = { none: 0, view: 1, edit: 2, owner: 3 };

/**
 * Load a document the actor may use at `need`. An invisible document is `not_found`, so ids can't
 * be probed; a visible one the actor can't change is `forbidden`.
 */
export async function requireDocument(
  db: Db,
  actor: Actor,
  id: string,
  need: Exclude<DocumentAccess, "none">,
  opts: { withDeleted?: boolean } = {},
): Promise<{ doc: DocumentRow; root: DocumentRow; access: DocumentAccess }> {
  const found = await loadDocument(db, actor.workspaceId, id, opts);
  if (!found) throw new CommandError("not_found", "Document not found");
  const access = await documentAccessOf(db, actor, found.root);
  if (access === "none") throw new CommandError("not_found", "Document not found");
  if (RANK[access] < RANK[need])
    throw new CommandError("forbidden", "You don't have permission to do this");
  return { ...found, access };
}

/** Members who opened any page of the tree by link (D28). */
async function linkViewers(db: Db, rootId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: schema.documentView.userId })
    .from(schema.documentView)
    .innerJoin(schema.document, eq(schema.document.id, schema.documentView.documentId))
    .where(and(eq(schema.document.rootId, rootId), eq(schema.documentView.viaLink, true)));
  return rows.map((r) => r.userId);
}

/** People who get a tree through their own `user:` group: owner, direct members, link viewers. */
export async function documentPeople(db: Db, root: DocumentRow): Promise<string[]> {
  const members = await db
    .select({ principalId: schema.documentMember.principalId })
    .from(schema.documentMember)
    .where(eq(schema.documentMember.documentId, root.id));
  const viewers =
    (await effectiveLinkAccess(db, root)) === "none" ? [] : await linkViewers(db, root.id);
  return [...new Set([root.ownerId, ...members.map((m) => m.principalId), ...viewers])];
}

/** The groups a container's documents sync to, matching who can see the container. */
export async function containerGroups(db: Db, root: DocumentRow): Promise<string[]> {
  switch (root.container) {
    case "workspace":
    case "initiative":
      return [groups.members(root.workspaceId)];
    case "team":
      return root.teamId ? [groups.team(root.teamId)] : [];
    case "issue": {
      if (!root.issueId) return [];
      const [issue] = await db
        .select({ teamId: schema.issue.teamId })
        .from(schema.issue)
        .where(eq(schema.issue.id, root.issueId));
      return issue ? [groups.team(issue.teamId)] : [];
    }
    case "project": {
      if (!root.projectId) return [];
      return ((await projectTeamIds(db, [root.projectId])).get(root.projectId) ?? []).map(
        groups.team,
      );
    }
    default:
      return [];
  }
}

/** Every group a tree's rows (pages and members) sync to. */
export async function documentGroups(db: Db, root: DocumentRow): Promise<string[]> {
  const people = await documentPeople(db, root);
  return [...(await containerGroups(db, root)), ...people.map(groups.user)];
}

/** All live pages of a tree, roots first. */
export async function treeRows(db: Db, rootId: string): Promise<DocumentRow[]> {
  const rows = await db
    .select()
    .from(schema.document)
    .where(and(eq(schema.document.rootId, rootId), isNull(schema.document.deletedAt)));
  return rows.sort((a, b) => a.depth - b.depth);
}

/**
 * Send a whole tree to people who just gained it through their `user:` group (shared with them,
 * or opened by link). The hub only regroups connections by team, so personal grants travel as
 * plain inserts; later edits reach them because the rows' groups now include `user:{them}`.
 */
/**
 * The comment threads and reactions on these pages (DOC17), as inserts or deletes for `to`. They
 * travel with their tree whenever it reaches or leaves someone.
 */
export async function treeComments(
  db: Db,
  documentIds: string[],
  to: string[],
  action: "I" | "D",
): Promise<PendingAction[]> {
  if (documentIds.length === 0 || to.length === 0) return [];
  const comments = await db
    .select()
    .from(schema.comment)
    .where(inArray(schema.comment.documentId, documentIds));
  if (comments.length === 0) return [];
  const reactions = await db
    .select()
    .from(schema.commentReaction)
    .where(inArray(schema.commentReaction.documentId, documentIds));
  // Roots before replies on insert; reactions go first on delete, like a thread delete.
  const ordered = [...comments].sort(
    (a, b) => Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)),
  );
  if (action === "D")
    return [
      ...reactions.map((r) => ({
        model: MODELS.commentReaction,
        modelId: r.id,
        action,
        syncGroups: to,
      })),
      ...ordered
        .reverse()
        .map((c) => ({ model: MODELS.comment, modelId: c.id, action, syncGroups: to })),
    ];
  return [
    ...ordered.map((c) => ({
      model: MODELS.comment,
      modelId: c.id,
      action,
      syncGroups: to,
      data: toSyncedComment(c) as unknown as Record<string, unknown>,
    })),
    ...reactions.map((r) => ({
      model: MODELS.commentReaction,
      modelId: r.id,
      action,
      syncGroups: to,
      data: toSyncedCommentReaction(r) as unknown as Record<string, unknown>,
    })),
  ];
}

export async function announceTree(
  db: Db,
  root: DocumentRow,
  principalIds: string[],
): Promise<PendingAction[]> {
  if (principalIds.length === 0) return [];
  const to = principalIds.map(groups.user);
  const pages = await treeRows(db, root.id);
  const members = await db
    .select()
    .from(schema.documentMember)
    .where(eq(schema.documentMember.documentId, root.id));
  return [
    ...pages.map((d) => ({
      model: MODELS.document,
      modelId: d.id,
      action: "I" as const,
      syncGroups: to,
      data: toSyncedDocument(d) as unknown as Record<string, unknown>,
    })),
    ...members.map((m) => ({
      model: MODELS.documentMember,
      modelId: m.id,
      action: "I" as const,
      syncGroups: to,
      data: toSyncedDocumentMember(m) as unknown as Record<string, unknown>,
    })),
    ...(await treeComments(
      db,
      pages.map((d) => d.id),
      to,
      "I",
    )),
  ];
}

/** Remove a tree from the replicas of people who no longer reach it any way. */
export async function withdrawTree(
  db: Db,
  root: DocumentRow,
  principalIds: string[],
  stillReaches: (principalId: string) => Promise<boolean>,
): Promise<PendingAction[]> {
  const gone: string[] = [];
  for (const p of principalIds) if (!(await stillReaches(p))) gone.push(p);
  if (gone.length === 0) return [];
  const to = gone.map(groups.user);
  const pages = await treeRows(db, root.id);
  return [
    ...(await treeComments(
      db,
      pages.map((d) => d.id),
      to,
      "D",
    )),
    ...pages.map((d) => ({
      model: MODELS.document,
      modelId: d.id,
      action: "D" as const,
      syncGroups: to,
    })),
  ];
}

/**
 * Roots of every tree the actor can open, for bootstrap. Same rule as `documentAccessOf`, worked
 * out in bulk so a bootstrap costs a few queries rather than one per document.
 */
export async function visibleDocumentRootIds(db: Db, actor: Actor): Promise<Set<string>> {
  const roots = await db
    .select()
    .from(schema.document)
    .where(
      and(
        eq(schema.document.workspaceId, actor.workspaceId),
        isNull(schema.document.parentId),
        isNull(schema.document.deletedAt),
      ),
    );
  if (roots.length === 0) return new Set();
  const memberRows = await db
    .select({ documentId: schema.documentMember.documentId, role: schema.documentMember.role })
    .from(schema.documentMember)
    .where(
      and(
        eq(schema.documentMember.workspaceId, actor.workspaceId),
        eq(schema.documentMember.principalId, actor.principalId),
      ),
    );
  const memberRole = new Map(memberRows.map((m) => [m.documentId, m.role]));
  const linkRows = await db
    .selectDistinct({ rootId: schema.document.rootId })
    .from(schema.documentView)
    .innerJoin(schema.document, eq(schema.document.id, schema.documentView.documentId))
    .where(
      and(
        eq(schema.documentView.workspaceId, actor.workspaceId),
        eq(schema.documentView.userId, actor.principalId),
        eq(schema.documentView.viaLink, true),
      ),
    );
  const viaLink = new Set(linkRows.map((r) => r.rootId));
  const issueIds = roots.flatMap((r) => (r.container === "issue" && r.issueId ? [r.issueId] : []));
  const issueTeam = new Map(
    issueIds.length
      ? (
          await db
            .select({ id: schema.issue.id, teamId: schema.issue.teamId })
            .from(schema.issue)
            .where(and(inArray(schema.issue.id, issueIds), isNull(schema.issue.deletedAt)))
        ).map((i) => [i.id, i.teamId])
      : [],
  );
  const projectTeams = await projectTeamIds(
    db,
    roots.flatMap((r) => (r.container === "project" && r.projectId ? [r.projectId] : [])),
  );
  const container = (r: DocumentRow): ContainerAccess => {
    if (r.container === "team") return teamAccess(actor, r.teamId);
    if (r.container === "issue") {
      const teamId = r.issueId ? issueTeam.get(r.issueId) : undefined;
      return teamId ? teamAccess(actor, teamId) : "none";
    }
    if (r.container === "project")
      return projectAccess(actor, (r.projectId && projectTeams.get(r.projectId)) || []);
    if (r.container === "initiative") return initiativeAccess(actor);
    return "none";
  };
  // Teams that turned off link sharing (DOC12): their documents' links count for nothing.
  const linkOff = new Set(
    (
      await db
        .select({ id: schema.team.id })
        .from(schema.team)
        .where(
          and(
            eq(schema.team.workspaceId, actor.workspaceId),
            eq(schema.team.docLinkSharing, false),
          ),
        )
    ).map((t) => t.id),
  );
  const policyTeam = (r: DocumentRow) =>
    r.container === "team"
      ? r.teamId
      : r.container === "issue" && r.issueId
        ? (issueTeam.get(r.issueId) ?? null)
        : null;
  const out = new Set<string>();
  for (const r of roots) {
    const off = linkOff.size > 0 && linkOff.has(policyTeam(r) ?? "");
    const access = documentAccess(off ? { ...r, linkAccess: "none" } : r, actor.principalId, {
      role: actor.role,
      memberRole: memberRole.get(r.id) ?? null,
      containerAccess: container(r),
      openedByLink: viaLink.has(r.id) && !off,
    });
    if (access !== "none") out.add(r.id);
  }
  return out;
}
