import { createHash, randomBytes } from "node:crypto";
import { schema } from "@clyra/db";
import {
  API_KEY_PREFIX,
  type ApiKeyGrant,
  type ApiKeyScope,
  type ApiKeyView,
  type CreateApiKeyInput,
  createApiKeySchema,
  newId,
} from "@clyra/domain";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import { activeRole } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { loadActor } from "../shared/policy.ts";

type Db = CommandContext["db"];

const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** last_used_at is written at most this often per key, so busy scripts don't write every request. */
const LAST_USED_RESOLUTION_MS = 60_000;

type Row = typeof schema.apiKey.$inferSelect;

const view = (r: Row): ApiKeyView => ({
  id: r.id,
  label: r.label,
  scope: r.scope as ApiKeyScope,
  teamIds: r.teamIds ?? null,
  prefix: r.prefix,
  principalId: r.principalId,
  expiresAt: r.expiresAt?.toISOString() ?? null,
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

/** Keys are managed only from a signed-in session: a key can't mint or revoke keys. */
function requireSession(ctx: CommandContext) {
  if (ctx.apiKey) throw new CommandError("forbidden", "API keys can't be managed with an API key");
}

/**
 * Create a personal API key for one workspace. The secret is returned once and only its hash is
 * stored. Admin scope needs an owner or admin; team restrictions must name teams the owner can see.
 */
export async function createApiKey(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateApiKeyInput,
): Promise<{ key: ApiKeyView; secret: string }> {
  requireSession(ctx);
  const data = createApiKeySchema.parse(input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    if (data.scope === "admin" && actor.role !== "owner" && actor.role !== "admin")
      throw new CommandError("forbidden", "Only owners and admins can create admin keys", "scope");
    const teamIds = data.teamIds?.length ? [...new Set(data.teamIds)] : null;
    if (teamIds?.some((t) => !actor.teamIds.has(t)))
      throw new CommandError("validation", "You can only pick teams you can see", "teamIds");

    const secret = API_KEY_PREFIX + randomBytes(32).toString("base64url");
    const [row] = await tx
      .insert(schema.apiKey)
      .values({
        id: newId(),
        workspaceId,
        principalId: ctx.principalId,
        label: data.label,
        scope: data.scope,
        teamIds,
        tokenHash: hashSecret(secret),
        prefix: secret.slice(0, API_KEY_PREFIX.length + 6),
        expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
      })
      .returning();
    if (!row) throw new Error("api key insert returned nothing");
    await audit(tx, ctx, workspaceId, "api_key.created", {
      keyId: row.id,
      label: row.label,
      scope: row.scope,
      teamIds,
      expiresAt: data.expiresAt ?? null,
    });
    return { key: view(row), secret };
  });
}

/**
 * Live (unrevoked) keys: your own, or with `all`, every member's (owners and admins only, so they
 * can see what can reach the workspace and revoke it).
 */
export async function listApiKeys(
  ctx: CommandContext,
  workspaceId: string,
  opts: { all?: boolean } = {},
): Promise<ApiKeyView[]> {
  requireSession(ctx);
  const role = await activeRole(ctx.db, workspaceId, ctx);
  if (opts.all && role !== "owner" && role !== "admin")
    throw new CommandError("forbidden", "Only owners and admins can see every member's keys");
  const rows = await ctx.db
    .select()
    .from(schema.apiKey)
    .where(
      and(
        eq(schema.apiKey.workspaceId, workspaceId),
        isNull(schema.apiKey.revokedAt),
        opts.all ? undefined : eq(schema.apiKey.principalId, ctx.principalId),
      ),
    )
    .orderBy(desc(schema.apiKey.createdAt));
  return rows.map(view);
}

/** Revoke a key: your own, or any member's if you're an owner or admin. Takes effect at once. */
export async function revokeApiKey(ctx: CommandContext, workspaceId: string, keyId: string) {
  requireSession(ctx);
  await ctx.db.transaction(async (tx) => {
    const role = await activeRole(tx, workspaceId, ctx);
    const [row] = await tx
      .select()
      .from(schema.apiKey)
      .where(
        and(
          eq(schema.apiKey.id, keyId),
          eq(schema.apiKey.workspaceId, workspaceId),
          isNull(schema.apiKey.revokedAt),
        ),
      );
    const mayRevoke =
      row && (row.principalId === ctx.principalId || role === "owner" || role === "admin");
    if (!mayRevoke) throw new CommandError("not_found", "API key not found");
    await tx
      .update(schema.apiKey)
      .set({ revokedAt: new Date() })
      .where(eq(schema.apiKey.id, keyId));
    await audit(tx, ctx, workspaceId, "api_key.revoked", {
      keyId,
      label: row.label,
      ownerId: row.principalId,
    });
  });
}

/**
 * Turn a presented secret into the principal and grant it stands for, or null when the key is
 * unknown, revoked, expired, or its owner is no longer an active member of the workspace.
 */
export async function resolveApiKey(
  db: Db,
  secret: string,
): Promise<{ principalId: string; grant: ApiKeyGrant } | null> {
  if (!secret.startsWith(API_KEY_PREFIX) || secret.length > 200) return null;
  const now = new Date();
  const [row] = await db
    .select({ key: schema.apiKey })
    .from(schema.apiKey)
    .innerJoin(
      schema.member,
      and(
        eq(schema.member.workspaceId, schema.apiKey.workspaceId),
        eq(schema.member.principalId, schema.apiKey.principalId),
        eq(schema.member.status, "active"),
      ),
    )
    .where(and(eq(schema.apiKey.tokenHash, hashSecret(secret)), isNull(schema.apiKey.revokedAt)));
  const key = row?.key;
  if (!key || (key.expiresAt && key.expiresAt <= now)) return null;
  await db
    .update(schema.apiKey)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(schema.apiKey.id, key.id),
        or(
          isNull(schema.apiKey.lastUsedAt),
          lt(schema.apiKey.lastUsedAt, new Date(now.getTime() - LAST_USED_RESOLUTION_MS)),
        ),
      ),
    );
  return {
    principalId: key.principalId,
    grant: {
      id: key.id,
      workspaceId: key.workspaceId,
      scope: key.scope as ApiKeyScope,
      teamIds: key.teamIds ?? null,
    },
  };
}
