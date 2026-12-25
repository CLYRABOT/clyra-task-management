import { schema } from "@clyra/db";
import {
  type DocumentSearchHit,
  type IssueSearchHit,
  isEmptySearch,
  isExactIdentifier,
  type ProjectSearchHit,
  parseSearchQuery,
  type SearchRequest,
  type SearchResponse,
  searchRequestSchema,
} from "@clyra/domain";
import { and, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { visibleDocumentRootIds } from "../document-access/index.ts";
import type { CommandContext } from "../shared/context.ts";
import { can, loadActor } from "../shared/policy.ts";
import { parse } from "../shared/validate.ts";

const MAX_RESULTS = 500;

/** Words safe to put in a tsquery: letters and digits only, each as a prefix match. */
const prefixQuery = (terms: string[]) =>
  terms
    .map((t) => t.replace(/[^\p{L}\p{N}]+/gu, " ").trim())
    .flatMap((t) => t.split(" "))
    .filter(Boolean)
    .map((t) => `${t}:*`)
    .join(" & ");

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * Workspace search (S3). Visibility is part of the SQL: only issues in teams the actor can see,
 * so private teams and guest grants can't leak through counts or ranking. A query that is
 * exactly one identifier finds that issue even when it's archived.
 */
export async function searchWorkspace(
  ctx: CommandContext,
  workspaceId: string,
  input: SearchRequest,
): Promise<SearchResponse> {
  const req = parse(searchRequestSchema, input);
  const q = parseSearchQuery(req.q);
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const teamIds = [...actor.teamIds];
  // @mentions are filters the client applies; on their own they don't search anything.
  if (isEmptySearch({ ...q, mentions: [] }))
    return { issues: [], projects: [], documents: [], nextCursor: null };
  const documents = req.cursor === 0 ? await searchDocuments(ctx, actor, workspaceId, q) : [];
  if (teamIds.length === 0) return { issues: [], projects: [], documents, nextCursor: null };

  const tsParts: SQL[] = [];
  const prefix = prefixQuery(q.terms);
  if (prefix) tsParts.push(sql`to_tsquery('simple', ${prefix})`);
  for (const p of q.phrases) tsParts.push(sql`phraseto_tsquery('simple', ${p})`);
  const tsq = tsParts.length ? sql.join(tsParts, sql` && `) : null;

  const i = schema.issue;
  const textMatch = tsq
    ? or(
        sql`${i.searchVector} @@ (${tsq})`,
        sql`exists (select 1 from ${schema.comment} c where c.issue_id = ${i.id} and c.search_vector @@ (${tsq}))`,
      )
    : undefined;
  // Identifiers: the current KEY-number, or an old one kept after a move.
  const idMatch = q.ids.length
    ? or(
        ...q.ids.map((r) => sql`(${schema.team.key} = ${r.key} and ${i.number} = ${r.number})`),
        sql`${i.id} in (select a.issue_id from ${schema.issueIdentifierAlias} a where a.workspace_id = ${workspaceId} and a.identifier in (${sql.join(
          q.ids.map((r) => sql`${r.identifier}`),
          sql`, `,
        )}))`,
      )
    : undefined;
  const exact = isExactIdentifier(q);
  // Text and identifiers together: either one finds the issue (an id is a strong hint).
  const match = textMatch && idMatch ? or(textMatch, idMatch) : (textMatch ?? idMatch);
  const archived = req.includeArchived
    ? undefined
    : exact && idMatch
      ? or(isNull(i.archivedAt), idMatch)
      : isNull(i.archivedAt);

  const idFirst = idMatch ? sql`case when ${idMatch} then 0 else 1 end` : sql`1`;
  const order =
    req.sort === "updated"
      ? [idFirst, desc(i.updatedAt)]
      : req.sort === "created"
        ? [idFirst, desc(i.createdAt)]
        : tsq
          ? [idFirst, sql`ts_rank(${i.searchVector}, ${tsq}) desc`, desc(i.updatedAt)]
          : [idFirst, desc(i.updatedAt)];

  const limit = Math.min(req.limit, MAX_RESULTS - req.cursor);
  const rows = await ctx.db
    .select({
      id: i.id,
      number: i.number,
      key: schema.team.key,
      title: i.title,
      teamId: i.teamId,
      stateId: i.stateId,
      stateType: schema.workflowState.type,
      assigneeId: i.assigneeId,
      archivedAt: i.archivedAt,
      updatedAt: i.updatedAt,
      createdAt: i.createdAt,
      byId: idMatch ? sql<boolean>`${idMatch}` : sql<boolean>`false`,
      inTitle: tsq ? sql<boolean>`${i.searchVector} @@ (${tsq})` : sql<boolean>`false`,
    })
    .from(i)
    .innerJoin(schema.team, eq(schema.team.id, i.teamId))
    .innerJoin(schema.workflowState, eq(schema.workflowState.id, i.stateId))
    .where(
      and(
        eq(i.workspaceId, workspaceId),
        inArray(i.teamId, teamIds),
        isNull(i.deletedAt),
        archived,
        match,
      ),
    )
    .orderBy(...order)
    .limit(limit + 1)
    .offset(req.cursor);

  const page = rows.slice(0, limit);
  const issues: IssueSearchHit[] = page.map((r) => ({
    id: r.id,
    identifier: `${r.key}-${r.number}`,
    title: r.title,
    teamId: r.teamId,
    stateId: r.stateId,
    stateType: r.stateType,
    assigneeId: r.assigneeId,
    archivedAt: r.archivedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    matchedIn: r.byId ? "id" : r.inTitle ? "title" : "comment",
  }));
  const more = rows.length > limit && req.cursor + limit < MAX_RESULTS;

  return {
    issues,
    projects: req.cursor === 0 ? await searchProjects(ctx, actor, workspaceId, q) : [],
    documents,
    nextCursor: more ? req.cursor + limit : null,
  };
}

/** Projects by name: few enough per workspace that a LIKE scan is fine. */
async function searchProjects(
  ctx: CommandContext,
  actor: Awaited<ReturnType<typeof loadActor>>,
  workspaceId: string,
  q: ReturnType<typeof parseSearchQuery>,
): Promise<ProjectSearchHit[]> {
  const words = [...q.terms, ...q.phrases];
  if (!words.length) return [];
  const p = schema.project;
  const rows = await ctx.db
    .select({ id: p.id, name: p.name, status: p.status, updatedAt: p.updatedAt })
    .from(p)
    .where(
      and(
        eq(p.workspaceId, workspaceId),
        isNull(p.deletedAt),
        ...words.map((w) => ilike(p.name, `%${escapeLike(w)}%`)),
      ),
    )
    .orderBy(desc(p.updatedAt))
    .limit(20);
  if (!rows.length) return [];
  const links = await ctx.db
    .select({ projectId: schema.projectTeam.projectId, teamId: schema.projectTeam.teamId })
    .from(schema.projectTeam)
    .where(
      inArray(
        schema.projectTeam.projectId,
        rows.map((r) => r.id),
      ),
    );
  return rows
    .filter((r) =>
      can(actor, "project.read", {
        teamIds: links.filter((l) => l.projectId === r.id).map((l) => l.teamId),
      }),
    )
    .map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

/**
 * Documents by title and body (DOC14). Only trees the actor can open: the visible roots are
 * worked out first, so a private document never shows up, not even as a count.
 */
async function searchDocuments(
  ctx: CommandContext,
  actor: Awaited<ReturnType<typeof loadActor>>,
  workspaceId: string,
  q: ReturnType<typeof parseSearchQuery>,
): Promise<DocumentSearchHit[]> {
  const words = [...q.terms, ...q.phrases];
  if (!words.length) return [];
  const roots = [...(await visibleDocumentRootIds(ctx.db, actor))];
  if (!roots.length) return [];
  const d = schema.document;
  const inTitle = and(...words.map((w) => ilike(d.title, `%${escapeLike(w)}%`)));
  const rows = await ctx.db
    .select({
      id: d.id,
      title: d.title,
      icon: d.icon,
      updatedAt: d.updatedAt,
      inTitle: sql<boolean>`coalesce(${inTitle}, false)`,
    })
    .from(d)
    .where(
      and(
        eq(d.workspaceId, workspaceId),
        inArray(d.rootId, roots),
        isNull(d.deletedAt),
        and(
          ...words.map((w) =>
            or(ilike(d.title, `%${escapeLike(w)}%`), ilike(d.contentMd, `%${escapeLike(w)}%`)),
          ),
        ),
      ),
    )
    .orderBy(sql`case when ${inTitle} then 0 else 1 end`, desc(d.updatedAt))
    .limit(30);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    icon: r.icon,
    updatedAt: r.updatedAt.toISOString(),
    matchedIn: r.inTitle ? "title" : "content",
  }));
}
