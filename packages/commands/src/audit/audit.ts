import { schema } from "@clyra/db";
import {
  AUTH_AUDIT_TYPES,
  type AuditEntryView,
  type AuditEventType,
  type AuditQuery,
  auditQuerySchema,
  newId,
} from "@clyra/domain";
import { and, desc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { CommandContext, RequestInfo, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { loadActor } from "../shared/policy.ts";
import { parse } from "../shared/validate.ts";

type Db = CommandContext["db"] | Tx;

/**
 * Record an audit entry. Call it inside the command's transaction, so the entry exists exactly
 * when the change does. Entries never go on the sync stream.
 */
export async function audit(
  tx: Db,
  ctx: Pick<CommandContext, "principalId" | "request" | "apiKey">,
  workspaceId: string,
  type: AuditEventType,
  metadata: Record<string, unknown> = {},
) {
  await tx.insert(schema.auditEntry).values({
    id: newId(),
    workspaceId,
    type,
    actorId: ctx.principalId,
    actorKind: ctx.apiKey ? "api_key" : "user",
    ip: ctx.request?.ip ?? null,
    userAgent: ctx.request?.userAgent ?? null,
    authMethod: ctx.apiKey ? "api_key" : (ctx.request?.authMethod ?? null),
    metadata: ctx.apiKey ? { ...metadata, apiKeyId: ctx.apiKey.id } : metadata,
  });
}

/**
 * Sign-in events come from Better Auth's hooks, which may not write to the database themselves
 * (ADR-0012): this command is their one way in. The account isn't tied to one workspace, so the
 * entry goes to every workspace the user is an active member of.
 */
export async function recordAuthEvent(
  db: CommandContext["db"],
  event: {
    userId: string;
    type: Extract<
      AuditEventType,
      | "user.login"
      | "user.logout"
      | "session.revoked"
      | "passkey.added"
      | "passkey.removed"
      | "user.email_changed"
    >;
    request?: RequestInfo | undefined;
    metadata?: Record<string, unknown>;
  },
) {
  const memberships = await db
    .select({ workspaceId: schema.member.workspaceId })
    .from(schema.member)
    .where(and(eq(schema.member.principalId, event.userId), eq(schema.member.status, "active")));
  if (memberships.length === 0) return;
  await db.insert(schema.auditEntry).values(
    memberships.map((m) => ({
      id: newId(),
      workspaceId: m.workspaceId,
      type: event.type,
      actorId: event.userId,
      actorKind: "user",
      ip: event.request?.ip ?? null,
      userAgent: event.request?.userAgent ?? null,
      authMethod: event.request?.authMethod ?? null,
      metadata: event.metadata ?? {},
    })),
  );
}

/** Newest first, a page at a time. Workspace owners only; a refused attempt is itself logged. */
export async function listAuditEntries(
  ctx: CommandContext,
  workspaceId: string,
  input: AuditQuery,
): Promise<{ entries: AuditEntryView[]; nextCursor: string | null }> {
  const q = parse(auditQuerySchema, input);
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  if (actor.role !== "owner") {
    await audit(ctx.db, ctx, workspaceId, "audit_log.access_denied");
    throw new CommandError("forbidden", "Only workspace owners can read the audit log");
  }
  const where = and(
    eq(schema.auditEntry.workspaceId, workspaceId),
    q.types?.length ? inArray(schema.auditEntry.type, q.types) : undefined,
    q.hideAuth ? notInArray(schema.auditEntry.type, [...AUTH_AUDIT_TYPES]) : undefined,
    q.cursor ? lt(schema.auditEntry.id, q.cursor) : undefined,
  );
  const rows = await ctx.db
    .select({
      entry: schema.auditEntry,
      actorName: schema.user.name,
    })
    .from(schema.auditEntry)
    .leftJoin(schema.user, eq(schema.user.id, schema.auditEntry.actorId))
    .where(where)
    .orderBy(desc(schema.auditEntry.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  return {
    entries: page.map(({ entry: e, actorName }) => ({
      id: e.id,
      type: e.type as AuditEventType,
      actorId: e.actorId,
      actorName,
      actorKind: e.actorKind,
      ip: e.ip,
      country: e.country,
      userAgent: e.userAgent,
      authMethod: e.authMethod,
      metadata: (e.metadata ?? {}) as Record<string, unknown>,
      createdAt: e.createdAt.toISOString(),
    })),
    nextCursor: rows.length > q.limit ? (page.at(-1)?.entry.id ?? null) : null,
  };
}

/** Daily retention: delete entries older than `days`, in bounded batches. */
export async function pruneAuditEntries(
  db: CommandContext["db"],
  opts: { days: number; batch?: number; rounds?: number },
) {
  const batch = opts.batch ?? 5000;
  let total = 0;
  for (let round = 0; round < (opts.rounds ?? 20); round++) {
    const res = await db.execute(sql`
      delete from audit_entry where id in (
        select id from audit_entry
        where created_at < now() - make_interval(days => ${opts.days})
        limit ${batch}
      )`);
    const n = res.rowCount ?? 0;
    total += n;
    if (n < batch) break;
  }
  return total;
}
