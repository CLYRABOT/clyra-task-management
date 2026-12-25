import { schema } from "@clyra/db";
import { memberRoleSchema } from "@clyra/domain";
import { and, eq, sql } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import type { Role } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS } from "../shared/models.ts";
import { loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

type MemberRow = typeof schema.member.$inferSelect;

/** The target's membership, locked so concurrent role and status changes serialize. */
async function lockMember(tx: Tx, workspaceId: string, principalId: string): Promise<MemberRow> {
  const [m] = await tx
    .select()
    .from(schema.member)
    .where(
      and(eq(schema.member.workspaceId, workspaceId), eq(schema.member.principalId, principalId)),
    )
    .for("update");
  if (!m) throw new CommandError("not_found", "Member not found");
  return m;
}

/**
 * Another active owner besides `principalId`. Locks every owner row of the workspace first, so two
 * owners demoting or suspending each other at the same moment can't both succeed.
 */
async function hasOtherActiveOwner(tx: Tx, workspaceId: string, principalId: string) {
  const owners = await tx
    .select({ principalId: schema.member.principalId, status: schema.member.status })
    .from(schema.member)
    .where(and(eq(schema.member.workspaceId, workspaceId), eq(schema.member.role, "owner")))
    .orderBy(schema.member.principalId)
    .for("update");
  return owners.some((o) => o.principalId !== principalId && o.status === "active");
}

/** Owners manage everyone; admins manage everyone except owners. */
function requireManager(actorRole: Role, target: MemberRow) {
  if (actorRole !== "owner" && actorRole !== "admin")
    throw new CommandError("forbidden", "Only owners and admins can manage members");
  if (target.role === "owner" && actorRole !== "owner")
    throw new CommandError("forbidden", "Only an owner can change another owner");
}

/** The member's row for teammates, plus a nudge for the member's own sessions to recheck access. */
function memberChanged(m: MemberRow, data: Record<string, unknown>): PendingAction[] {
  return [
    {
      model: MODELS.user,
      modelId: m.principalId,
      action: "U",
      syncGroups: [groups.workspace(m.workspaceId)],
      data,
    },
    {
      model: "group",
      modelId: m.principalId,
      action: "G",
      syncGroups: [groups.user(m.principalId)],
      data: { memberId: m.id },
    },
  ];
}

export async function changeMemberRole(
  ctx: CommandContext,
  workspaceId: string,
  principalId: string,
  input: { role: unknown },
) {
  const role = parse(memberRoleSchema, input.role);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const target = await lockMember(tx, workspaceId, principalId);
    requireManager(actor.role, target);
    if (role === "owner" && actor.role !== "owner")
      throw new CommandError("forbidden", "Only an owner can make someone an owner");
    if (target.role === role) return target;
    if (target.role === "owner" && !(await hasOtherActiveOwner(tx, workspaceId, principalId)))
      throw new CommandError("conflict", "The workspace needs at least one active owner");
    const [row] = await tx
      .update(schema.member)
      .set({ role })
      .where(eq(schema.member.id, target.id))
      .returning();
    if (!row) throw new Error("update failed");
    await audit(tx, ctx, workspaceId, "member.role_changed", {
      principalId,
      from: target.role,
      to: role,
    });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      memberChanged(row, { role }),
      ctx.clientTxId ?? null,
    );
    return row;
  });
}

async function setSuspended(
  tx: Tx,
  ctx: CommandContext,
  target: MemberRow,
  suspended: boolean,
): Promise<MemberRow> {
  const [row] = await tx
    .update(schema.member)
    .set(
      suspended
        ? { status: "suspended", suspendedAt: new Date(), suspendedBy: ctx.principalId }
        : { status: "active", suspendedAt: null, suspendedBy: null },
    )
    .where(eq(schema.member.id, target.id))
    .returning();
  if (!row) throw new Error("update failed");
  const self = target.principalId === ctx.principalId;
  await audit(
    tx,
    ctx,
    target.workspaceId,
    suspended ? (self ? "member.left" : "member.suspended") : "member.unsuspended",
    { principalId: target.principalId },
  );
  await appendSyncActions(
    tx,
    target.workspaceId,
    ctx.principalId,
    memberChanged(row, { status: row.status }),
    ctx.clientTxId ?? null,
  );
  return row;
}

/** Suspend a member: they keep their history, but every access check treats them as an outsider. */
export async function suspendMember(ctx: CommandContext, workspaceId: string, principalId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    if (principalId === ctx.principalId)
      throw new CommandError("validation", "Use Leave workspace to remove yourself");
    const target = await lockMember(tx, workspaceId, principalId);
    requireManager(actor.role, target);
    if (target.status === "suspended") return target;
    if (target.role === "owner" && !(await hasOtherActiveOwner(tx, workspaceId, principalId)))
      throw new CommandError("conflict", "The workspace needs at least one active owner");
    return setSuspended(tx, ctx, target, true);
  });
}

export async function unsuspendMember(
  ctx: CommandContext,
  workspaceId: string,
  principalId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const target = await lockMember(tx, workspaceId, principalId);
    requireManager(actor.role, target);
    if (target.status === "active") return target;
    return setSuspended(tx, ctx, target, false);
  });
}

/**
 * Leave a workspace: your membership is suspended, so an admin can let you back in later with
 * your history intact. The last active owner has to hand ownership over first.
 */
export async function leaveWorkspace(ctx: CommandContext, workspaceId: string) {
  return ctx.db.transaction(async (tx) => {
    await loadActor(tx, workspaceId, ctx);
    const me = await lockMember(tx, workspaceId, ctx.principalId);
    if (me.role === "owner" && !(await hasOtherActiveOwner(tx, workspaceId, ctx.principalId)))
      throw new CommandError(
        "conflict",
        "You're the only owner. Make someone else an owner before you leave.",
      );
    return setSuspended(tx, ctx, me, true);
  });
}

/** Members admin list: everyone in the workspace with status, join date and last activity. */
export async function listMembers(ctx: CommandContext, workspaceId: string) {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  if (actor.role !== "owner" && actor.role !== "admin")
    throw new CommandError("forbidden", "Only owners and admins can manage members");
  const lastSeen = ctx.db
    .select({
      userId: schema.session.userId,
      at: sql<Date>`max(${schema.session.updatedAt})`.as("at"),
    })
    .from(schema.session)
    .groupBy(schema.session.userId)
    .as("last_seen");
  const rows = await ctx.db
    .select({
      principalId: schema.member.principalId,
      role: schema.member.role,
      status: schema.member.status,
      joinedAt: schema.member.createdAt,
      suspendedAt: schema.member.suspendedAt,
      name: schema.user.name,
      username: schema.user.username,
      email: schema.user.email,
      image: schema.user.image,
      lastSeenAt: lastSeen.at,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.user.id, schema.member.principalId))
    .leftJoin(lastSeen, eq(lastSeen.userId, schema.member.principalId))
    .where(eq(schema.member.workspaceId, workspaceId))
    .orderBy(schema.user.name);
  return rows.map((r) => ({
    ...r,
    lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : null,
    joinedAt: r.joinedAt.toISOString(),
    suspendedAt: r.suspendedAt?.toISOString() ?? null,
  }));
}
