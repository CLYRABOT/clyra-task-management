import { schema } from "@clyra/db";
import {
  type ApiKeyGrant,
  LOGIN_METHODS,
  type LoginMethod,
  loginMethodAllowed,
  readWorkspaceSecurity,
} from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";

export type Role = "owner" | "admin" | "member" | "guest";

/**
 * Someone acting in a workspace: a bare principal (a job, or checking another person), a
 * signed-in session, which also has to pass the workspace's sign-in restrictions, or a request
 * made with a personal API key, which is held to the key's workspace, scope and teams.
 */
export type Who =
  | string
  | {
      principalId: string;
      loginMethod?: string | null | undefined;
      apiKey?: ApiKeyGrant | null | undefined;
    };

const asLoginMethod = (m: string | null): LoginMethod | null =>
  (LOGIN_METHODS as readonly string[]).includes(m ?? "") ? (m as LoginMethod) : null;

/**
 * The role of an active member. Suspended members and outsiders get `not_found`, so a
 * workspace's existence isn't revealed; a session signed in a way the workspace doesn't allow
 * gets `login_method_not_allowed`.
 */
export async function activeRole(
  tx: Tx | CommandContext["db"],
  workspaceId: string,
  who: Who,
): Promise<Role> {
  const principalId = typeof who === "string" ? who : who.principalId;
  const [m] = await tx
    .select({ role: schema.member.role, security: schema.workspace.security })
    .from(schema.member)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.member.workspaceId))
    .where(
      and(
        eq(schema.member.workspaceId, workspaceId),
        eq(schema.member.principalId, principalId),
        eq(schema.member.status, "active"),
      ),
    );
  if (!m) throw new CommandError("not_found", "Workspace not found");
  const key = typeof who === "string" ? null : (who.apiKey ?? null);
  if (key) {
    if (key.workspaceId !== workspaceId) throw new CommandError("not_found", "Workspace not found");
    // The key was created from a session that passed the sign-in rules, so they aren't re-applied.
    // Below admin scope, a key never acts with more than member rights.
    if (key.scope !== "admin" && (m.role === "owner" || m.role === "admin")) return "member";
    return m.role;
  }
  if (
    typeof who !== "string" &&
    who.loginMethod !== undefined &&
    !loginMethodAllowed(readWorkspaceSecurity(m.security), m.role, asLoginMethod(who.loginMethod))
  )
    throw new CommandError(
      "login_method_not_allowed",
      "This workspace doesn't allow the way you signed in. Sign in with an allowed method.",
    );
  return m.role;
}

/**
 * Membership + role check. Non-members get `not_found` (not `forbidden`) so a workspace's
 * existence isn't revealed to outsiders.
 */
export async function requireRole(
  tx: Tx | CommandContext["db"],
  workspaceId: string,
  who: Who,
  allowed: Role[],
): Promise<Role> {
  const role = await activeRole(tx, workspaceId, who);
  if (!allowed.includes(role))
    throw new CommandError("forbidden", "You don't have permission to do this");
  return role;
}

/** A unique violation, optionally of one named constraint. */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const err = e as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const pg = err?.code === "23505" ? err : err?.cause?.code === "23505" ? err.cause : null;
  return Boolean(pg) && (constraint === undefined || pg?.constraint === constraint);
}
