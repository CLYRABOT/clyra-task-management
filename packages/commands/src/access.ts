import { schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";

export type Role = "owner" | "admin" | "member" | "guest";

/**
 * Membership + role check. Non-members get `not_found` (not `forbidden`) so a workspace's
 * existence isn't revealed to outsiders.
 */
export async function requireRole(
  tx: Tx | CommandContext["db"],
  workspaceId: string,
  principalId: string,
  allowed: Role[],
): Promise<Role> {
  const [m] = await tx
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.workspaceId, workspaceId),
        eq(schema.member.principalId, principalId),
        eq(schema.member.status, "active"),
      ),
    );
  if (!m) throw new CommandError("not_found", "Workspace not found");
  if (!allowed.includes(m.role))
    throw new CommandError("forbidden", "You don't have permission to do this");
  return m.role;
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
