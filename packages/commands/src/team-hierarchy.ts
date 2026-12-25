/**
 * Sub-teams (Batch 3 T20): the tree itself. Placing a team checks the capability-capped depth and
 * loops, and keeps the membership rule: everyone on a sub-team (guests excepted) is on its parent.
 */
import { schema } from "@clyra/db";
import {
  setTeamParentSchema,
  TEAM_SUB_ACCESS,
  teamAncestors,
  teamParentProblem,
} from "@clyra/domain";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "./audit.ts";
import { capabilities } from "./capabilities.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedTeam } from "./models.ts";
import { authorize, loadActor, teamRowGroups } from "./policy.ts";
import { appendSyncActions, groups, type PendingAction } from "./sync.ts";
import { parse } from "./validate.ts";

/** Serializes tree changes in a workspace, so two moves can't build a loop between them. */
export async function lockTeamTree(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`team-tree:${workspaceId}`}, 0))`,
  );
}

/** The live (not deleted) teams of a workspace as tree nodes. */
export async function teamNodes(tx: Tx, workspaceId: string) {
  return tx
    .select({
      id: schema.team.id,
      parentId: schema.team.parentId,
      name: schema.team.name,
      retiredAt: schema.team.retiredAt,
    })
    .from(schema.team)
    .where(and(eq(schema.team.workspaceId, workspaceId), isNull(schema.team.deletedAt)));
}

/** Refuses a parent that's missing, retired, or would break the depth cap or make a loop. */
export async function requireTeamParent(
  tx: Tx,
  workspaceId: string,
  teamId: string,
  parentId: string,
) {
  const nodes = await teamNodes(tx, workspaceId);
  const parent = nodes.find((n) => n.id === parentId);
  if (!parent) throw new CommandError("not_found", "Parent team not found", "parentId");
  if (parent.retiredAt)
    throw new CommandError("validation", "A retired team can't take sub-teams", "parentId");
  const problem = teamParentProblem(nodes, teamId, parentId, capabilities().maxTeamDepth);
  if (problem) throw new CommandError("validation", problem, "parentId");
  return { nodes, parent };
}

/**
 * Throws unless the person may be on this team: when it has a parent, they must be on every team
 * above it. Guests are exempt (they see only what they're added to).
 */
export async function requireParentMembership(
  tx: Tx,
  workspaceId: string,
  teamId: string,
  principalId: string,
) {
  const nodes = await teamNodes(tx, workspaceId);
  const above = teamAncestors(nodes, teamId);
  if (!above.length) return;
  const [m] = await tx
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(
      and(eq(schema.member.workspaceId, workspaceId), eq(schema.member.principalId, principalId)),
    );
  if (m?.role === "guest") return;
  const on = await tx
    .select({ teamId: schema.teamMember.teamId })
    .from(schema.teamMember)
    .where(
      and(eq(schema.teamMember.principalId, principalId), inArray(schema.teamMember.teamId, above)),
    );
  const missing = above.find((id) => !on.some((r) => r.teamId === id));
  if (missing) {
    const name = nodes.find((n) => n.id === missing)?.name ?? "the parent team";
    throw new CommandError("conflict", `Join ${name} first: sub-team members are on its parent`);
  }
}

/**
 * Put a team under another one, or take it out (`parentId: null`). Needs team settings rights on
 * both. Its non-guest members must already be on the new parent; the conversion wizard (T23)
 * resolves anything more involved.
 */
export async function setTeamParent(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { parentId: string | null },
) {
  const { parentId } = parse(setTeamParentSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId });
    if (parentId) authorize(actor, "team.manage", { teamId: parentId });
    await lockTeamTree(tx, workspaceId);
    const [prev] = await tx
      .select()
      .from(schema.team)
      .where(
        and(
          eq(schema.team.id, teamId),
          eq(schema.team.workspaceId, workspaceId),
          isNull(schema.team.deletedAt),
        ),
      )
      .for("update");
    if (!prev) throw new CommandError("not_found", "Team not found");
    if (prev.parentId === parentId) return toSyncedTeam(prev);
    if (parentId) {
      const { nodes, parent } = await requireTeamParent(tx, workspaceId, teamId, parentId);
      // T21: nothing under a private parent is visible workspace-wide.
      if (!prev.private && (await isPrivateTeam(tx, parentId)))
        throw new CommandError(
          "validation",
          `${parent.name} is private, so make this team private first`,
          "parentId",
        );
      const chain = [parentId, ...teamAncestors(nodes, parentId)];
      const members = await tx
        .select({ principalId: schema.teamMember.principalId })
        .from(schema.teamMember)
        .innerJoin(
          schema.member,
          and(
            eq(schema.member.principalId, schema.teamMember.principalId),
            eq(schema.member.workspaceId, workspaceId),
          ),
        )
        .where(and(eq(schema.teamMember.teamId, teamId), ne(schema.member.role, "guest")));
      const onChain = members.length
        ? await tx
            .select({
              principalId: schema.teamMember.principalId,
              teamId: schema.teamMember.teamId,
            })
            .from(schema.teamMember)
            .where(
              and(
                inArray(schema.teamMember.teamId, chain),
                inArray(
                  schema.teamMember.principalId,
                  members.map((m) => m.principalId),
                ),
              ),
            )
        : [];
      const outside = members.filter(
        (m) =>
          !chain.every((t) =>
            onChain.some((r) => r.principalId === m.principalId && r.teamId === t),
          ),
      );
      if (outside.length)
        throw new CommandError(
          "conflict",
          `${outside.length === 1 ? "1 member isn't" : `${outside.length} members aren't`} on ${parent.name}; add them there first`,
          "parentId",
        );
    }
    const [team] = await tx
      .update(schema.team)
      .set({ parentId, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId,
      from: { parentId: prev.parentId },
      to: { parentId },
    });
    const actions: PendingAction[] = [
      {
        model: MODELS.team,
        modelId: teamId,
        action: "U",
        syncGroups: teamRowGroups(team),
        data: { parentId },
      },
    ];
    // A restricted sub-team follows its parent's members, so who sees it may have changed.
    if (team.private && team.subAccess === "restricted")
      actions.push(...(await everyoneRegroups(tx, workspaceId, teamId)));
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedTeam(team);
  });
}

/** Live sub-teams directly under a team; deleting or retiring the parent waits for them. */
export async function liveSubTeams(db: Pick<Tx, "select">, teamId: string) {
  return db
    .select({ id: schema.team.id, name: schema.team.name })
    .from(schema.team)
    .where(and(eq(schema.team.parentId, teamId), isNull(schema.team.deletedAt)));
}

/** Deleting or retiring a parent would strand its sub-teams: move or close them first. */
export async function refuseWithSubTeams(db: Pick<Tx, "select">, teamId: string, what: string) {
  const subs = await liveSubTeams(db, teamId);
  if (subs.length)
    throw new CommandError(
      "conflict",
      `Move or delete its sub-teams (${subs.map((s) => s.name).join(", ")}) before you ${what} it`,
    );
}

async function isPrivateTeam(tx: Tx, teamId: string) {
  const [t] = await tx
    .select({ private: schema.team.private })
    .from(schema.team)
    .where(eq(schema.team.id, teamId));
  return !!t?.private;
}

/** Group changes telling every member's sessions to work out access to a team again. */
async function everyoneRegroups(tx: Tx, workspaceId: string, teamId: string) {
  const people = await tx
    .select({ id: schema.member.principalId })
    .from(schema.member)
    .where(eq(schema.member.workspaceId, workspaceId));
  return people.map(
    (p): PendingAction => ({
      model: "group",
      modelId: teamId,
      action: "G",
      syncGroups: [groups.user(p.id)],
      data: { teamId },
    }),
  );
}

/** Restricted private sub-teams right under a team: joining or leaving it changes who sees them. */
export async function restrictedSubTeamIds(tx: Tx, teamId: string) {
  const rows = await tx
    .select({ id: schema.team.id })
    .from(schema.team)
    .where(
      and(
        eq(schema.team.parentId, teamId),
        eq(schema.team.private, true),
        eq(schema.team.subAccess, "restricted"),
        isNull(schema.team.deletedAt),
      ),
    );
  return rows.map((r) => r.id);
}

/** Whether any live sub-team of this team is public (a private parent can't have one, T21). */
export async function hasPublicSubTeam(tx: Tx, teamId: string) {
  const rows = await tx
    .select({ id: schema.team.id })
    .from(schema.team)
    .where(
      and(
        eq(schema.team.parentId, teamId),
        eq(schema.team.private, false),
        isNull(schema.team.deletedAt),
      ),
    );
  return rows.length > 0;
}

/** Whether a team sits under a private parent (then it must stay private, T21). */
export async function parentIsPrivate(tx: Tx, teamId: string) {
  const [t] = await tx
    .select({ parentId: schema.team.parentId })
    .from(schema.team)
    .where(eq(schema.team.id, teamId));
  return t?.parentId ? isPrivateTeam(tx, t.parentId) : false;
}

/**
 * Who sees a private sub-team besides its members (T21): `restricted` opens it to the parent's
 * members, `private` keeps it closed. Team owners and admins.
 */
export async function setTeamSubAccess(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: { subAccess: string },
) {
  const { subAccess } = parse(z.object({ subAccess: z.enum(TEAM_SUB_ACCESS) }), input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId });
    const [prev] = await tx
      .select()
      .from(schema.team)
      .where(and(eq(schema.team.id, teamId), eq(schema.team.workspaceId, workspaceId)))
      .for("update");
    if (!prev) throw new CommandError("not_found", "Team not found");
    if (!prev.parentId || !prev.private)
      throw new CommandError("validation", "Only private sub-teams have this setting", "subAccess");
    if (prev.subAccess === subAccess) return toSyncedTeam(prev);
    const [team] = await tx
      .update(schema.team)
      .set({ subAccess, updatedAt: new Date() })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId,
      from: { subAccess: prev.subAccess },
      to: { subAccess },
    });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.team,
          modelId: teamId,
          action: "U",
          syncGroups: teamRowGroups(team),
          data: { subAccess },
        },
        ...(await everyoneRegroups(tx, workspaceId, teamId)),
      ],
      ctx.clientTxId ?? null,
    );
    return toSyncedTeam(team);
  });
}
