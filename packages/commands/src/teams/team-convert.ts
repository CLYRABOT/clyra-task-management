/**
 * Convert a team into a sub-team (Batch 3 T23). The wizard first asks for a plan (a dry run that
 * changes nothing), shows the conflicts, and then applies the person's choices in one transaction:
 * members onto the parent, statuses mapped to the parent's, duplicate labels merged or renamed,
 * and open cycles folded into the parent's schedule.
 */
import { schema } from "@clyra/db";
import {
  type ConvertToSubTeamInput,
  convertToSubTeamSchema,
  newId,
  type SubTeamPlan,
  teamAncestors,
} from "@clyra/domain";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import { foldTeamCycles, openCycle } from "../cycles/index.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedIssueLabel, toSyncedTeam } from "../shared/models.ts";
import { type Actor, authorize, loadActor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { insertTeamMember } from "../states/index.ts";
import { lockTeamTree, requireTeamParent, teamNodes } from "../team-hierarchy/index.ts";

type StateRow = typeof schema.workflowState.$inferSelect;

const loadStates = (tx: Tx, teamId: string) =>
  tx
    .select()
    .from(schema.workflowState)
    .where(eq(schema.workflowState.teamId, teamId))
    .orderBy(asc(schema.workflowState.position));

/** The parent state an own state maps to by default: the first one of the same kind. */
function suggest(state: StateRow, parentStates: StateRow[]) {
  return (
    parentStates.find((s) => s.type === state.type) ??
    parentStates.find((s) => s.type === "unstarted") ??
    parentStates[0]
  );
}

async function buildPlan(
  tx: Tx,
  actor: Actor,
  workspaceId: string,
  teamId: string,
  parentId: string,
): Promise<SubTeamPlan> {
  authorize(actor, "team.manage", { teamId });
  authorize(actor, "team.manage", { teamId: parentId });
  const [team] = await tx
    .select()
    .from(schema.team)
    .where(
      and(
        eq(schema.team.id, teamId),
        eq(schema.team.workspaceId, workspaceId),
        isNull(schema.team.deletedAt),
      ),
    );
  if (!team) throw new CommandError("not_found", "Team not found");
  const [parent] = await tx.select().from(schema.team).where(eq(schema.team.id, parentId));
  if (!parent) throw new CommandError("not_found", "Parent team not found", "parentId");
  const blockers: string[] = [];
  if (team.parentId === parentId) blockers.push(`${team.name} is already under ${parent.name}`);
  try {
    await requireTeamParent(tx, workspaceId, teamId, parentId);
  } catch (e) {
    blockers.push(e instanceof Error ? e.message : String(e));
  }
  if (parent.private && !team.private)
    blockers.push(`${parent.name} is private: make ${team.name} private first (Access settings)`);

  // Members who'd break "sub-team members are on the parent" (guests are exempt).
  const nodes = await teamNodes(tx, workspaceId);
  const chain = [parentId, ...teamAncestors(nodes, parentId)];
  const members = await tx
    .select({ principalId: schema.teamMember.principalId, name: schema.user.name })
    .from(schema.teamMember)
    .innerJoin(
      schema.member,
      and(
        eq(schema.member.principalId, schema.teamMember.principalId),
        eq(schema.member.workspaceId, workspaceId),
      ),
    )
    .innerJoin(schema.user, eq(schema.user.id, schema.teamMember.principalId))
    .where(and(eq(schema.teamMember.teamId, teamId), ne(schema.member.role, "guest")));
  const onParent = members.length
    ? await tx
        .select({ principalId: schema.teamMember.principalId, teamId: schema.teamMember.teamId })
        .from(schema.teamMember)
        .where(inArray(schema.teamMember.teamId, chain))
    : [];
  const missingMembers = members.filter(
    (m) =>
      !chain.every((t) => onParent.some((r) => r.principalId === m.principalId && r.teamId === t)),
  );

  const [own, parentStates] = await Promise.all([loadStates(tx, teamId), loadStates(tx, parentId)]);
  const counts = await tx
    .select({ stateId: schema.issue.stateId, n: sql<number>`count(*)::int` })
    .from(schema.issue)
    .where(and(eq(schema.issue.teamId, teamId), isNull(schema.issue.deletedAt)))
    .groupBy(schema.issue.stateId);
  const states = own.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.type,
    issueCount: counts.find((c) => c.stateId === s.id)?.n ?? 0,
    suggestedId: suggest(s, parentStates)?.id ?? "",
  }));

  // Team labels that share a name with one of the parent's (labels are offered from both).
  const [mine, theirs] = await Promise.all(
    [teamId, parentId].map((id) =>
      tx
        .select()
        .from(schema.label)
        .where(and(eq(schema.label.teamId, id), eq(schema.label.isGroup, false))),
    ),
  );
  const labelUse = mine?.length
    ? await tx
        .select({ labelId: schema.issueLabel.labelId, n: sql<number>`count(*)::int` })
        .from(schema.issueLabel)
        .where(
          inArray(
            schema.issueLabel.labelId,
            mine.map((l) => l.id),
          ),
        )
        .groupBy(schema.issueLabel.labelId)
    : [];
  const labels = (mine ?? []).flatMap((l) => {
    const twin = theirs?.find((p) => p.name.toLowerCase() === l.name.toLowerCase());
    return twin
      ? [
          {
            id: l.id,
            name: l.name,
            parentLabelId: twin.id,
            issueCount: labelUse.find((u) => u.labelId === l.id)?.n ?? 0,
          },
        ]
      : [];
  });

  let cycles: SubTeamPlan["cycles"] = null;
  if (parent.cyclesEnabled) {
    const open = await tx
      .select()
      .from(schema.cycle)
      .where(and(eq(schema.cycle.teamId, teamId), isNull(schema.cycle.completedAt)))
      .orderBy(asc(schema.cycle.startsOn));
    const inCycle = open.length
      ? await tx
          .select({ cycleId: schema.issue.cycleId, n: sql<number>`count(*)::int` })
          .from(schema.issue)
          .where(
            and(
              inArray(
                schema.issue.cycleId,
                open.map((c) => c.id),
              ),
              isNull(schema.issue.deletedAt),
            ),
          )
          .groupBy(schema.issue.cycleId)
      : [];
    const targetId = await openCycle(tx, parentId);
    const [target] = targetId
      ? await tx.select().from(schema.cycle).where(eq(schema.cycle.id, targetId))
      : [];
    cycles = {
      open: open.map((c) => ({
        id: c.id,
        number: c.number,
        name: c.name,
        issueCount: inCycle.find((x) => x.cycleId === c.id)?.n ?? 0,
      })),
      target: target ? { id: target.id, number: target.number, name: target.name } : null,
    };
  }

  return {
    parent: {
      id: parent.id,
      name: parent.name,
      private: parent.private,
      cyclesEnabled: parent.cyclesEnabled,
    },
    blockers,
    missingMembers,
    states,
    parentStates: parentStates.map((s) => ({ id: s.id, name: s.name, type: s.type })),
    labels,
    cycles,
  };
}

/** The dry run: what converting would change, and what stands in the way. Changes nothing. */
export async function planSubTeamConversion(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  parentId: string,
): Promise<SubTeamPlan> {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    return buildPlan(tx, actor, workspaceId, teamId, parentId);
  });
}

/** Apply the conversion with the person's choices, all or nothing. */
export async function convertToSubTeam(
  ctx: CommandContext,
  workspaceId: string,
  teamId: string,
  input: ConvertToSubTeamInput,
) {
  const choice = parse(convertToSubTeamSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await lockTeamTree(tx, workspaceId);
    await tx
      .select({ id: schema.team.id })
      .from(schema.team)
      .where(eq(schema.team.id, teamId))
      .for("update");
    const plan = await buildPlan(tx, actor, workspaceId, teamId, choice.parentId);
    if (plan.blockers.length)
      throw new CommandError("conflict", plan.blockers[0] ?? "Can't convert");
    if (plan.missingMembers.length && !choice.addMembers)
      throw new CommandError(
        "conflict",
        `${plan.missingMembers.length} member(s) aren't on ${plan.parent.name}`,
        "addMembers",
      );
    const actions: PendingAction[] = [];

    // 1. Members onto the parent (and anything above it), so the membership rule holds.
    if (plan.missingMembers.length) {
      authorize(actor, "team.members", { teamId: choice.parentId });
      const nodes = await teamNodes(tx, workspaceId);
      const chain = [...teamAncestors(nodes, choice.parentId).reverse(), choice.parentId];
      for (const m of plan.missingMembers)
        for (const t of chain) await insertTeamMember(tx, ctx, workspaceId, t, m.principalId);
    }

    // 2. The parent link and inheritance.
    const [team] = await tx
      .update(schema.team)
      .set({
        parentId: choice.parentId,
        inheritStates: choice.inheritStates,
        updatedAt: new Date(),
      })
      .where(eq(schema.team.id, teamId))
      .returning();
    if (!team) throw new CommandError("not_found", "Team not found");
    actions.push({
      model: MODELS.team,
      modelId: teamId,
      action: "U",
      syncGroups: teamRowGroups(team),
      data: { parentId: team.parentId, inheritStates: team.inheritStates },
    });

    // 3. Statuses: each own state's issues go to the chosen parent state.
    let remapped = 0;
    if (choice.inheritStates) {
      const parentIds = new Set(plan.parentStates.map((s) => s.id));
      for (const s of plan.states) {
        const to = choice.stateMap[s.id] ?? s.suggestedId;
        if (!parentIds.has(to))
          throw new CommandError("validation", `Pick a ${plan.parent.name} status for ${s.name}`);
        const moved = await tx
          .update(schema.issue)
          .set({ stateId: to, updatedAt: new Date() })
          .where(and(eq(schema.issue.teamId, teamId), eq(schema.issue.stateId, s.id)))
          .returning({ id: schema.issue.id });
        remapped += moved.length;
        for (const m of moved)
          actions.push({
            model: MODELS.issue,
            modelId: m.id,
            action: "U",
            syncGroups: [groups.team(teamId)],
            data: { stateId: to },
          });
      }
    }

    // 4. Duplicate labels: merge into the parent's, or rename to keep both apart.
    for (const l of plan.labels) {
      const how = choice.labels[l.id] ?? "rename";
      if (how === "rename") {
        const name = `${l.name} (${team.key})`.slice(0, 48);
        await tx.update(schema.label).set({ name }).where(eq(schema.label.id, l.id));
        actions.push({
          model: MODELS.label,
          modelId: l.id,
          action: "U",
          syncGroups: [groups.team(teamId)],
          data: { name },
        });
        continue;
      }
      actions.push(...(await mergeLabelInto(tx, workspaceId, l.id, l.parentLabelId, teamId)));
    }

    // 5. Cycles: the parent's schedule takes over.
    let folded = 0;
    if (plan.cycles)
      folded = await foldTeamCycles(
        tx,
        teamId,
        plan.cycles.target?.id ?? null,
        ctx.principalId,
        actions,
      );

    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId,
      from: { parentId: null },
      to: { parentId: choice.parentId, inheritStates: choice.inheritStates },
    });
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    const [fresh] = await tx.select().from(schema.team).where(eq(schema.team.id, teamId));
    return {
      team: toSyncedTeam(fresh ?? team),
      membersAdded: plan.missingMembers.length,
      issuesRemapped: remapped,
      labelsMerged: plan.labels.filter((l) => choice.labels[l.id] === "merge").length,
      cyclesFolded: folded,
    };
  });
}

/** Moves a label's issues onto another label and deletes it. */
async function mergeLabelInto(
  tx: Tx,
  workspaceId: string,
  fromId: string,
  toId: string,
  teamId: string,
): Promise<PendingAction[]> {
  const links = await tx
    .select({ id: schema.issueLabel.id, issueId: schema.issueLabel.issueId })
    .from(schema.issueLabel)
    .where(eq(schema.issueLabel.labelId, fromId));
  const issueIds = links.map((l) => l.issueId);
  const has = new Set(
    issueIds.length
      ? (
          await tx
            .select({ issueId: schema.issueLabel.issueId })
            .from(schema.issueLabel)
            .where(
              and(
                eq(schema.issueLabel.labelId, toId),
                inArray(schema.issueLabel.issueId, issueIds),
              ),
            )
        ).map((r) => r.issueId)
      : [],
  );
  const added = issueIds
    .filter((id) => !has.has(id))
    .map((issueId) => ({ id: newId(), workspaceId, issueId, labelId: toId }));
  if (links.length)
    await tx.delete(schema.issueLabel).where(
      inArray(
        schema.issueLabel.id,
        links.map((l) => l.id),
      ),
    );
  if (added.length) await tx.insert(schema.issueLabel).values(added);
  await tx.delete(schema.label).where(eq(schema.label.id, fromId));
  const g = [groups.team(teamId)];
  return [
    ...links.map((l) => ({
      model: MODELS.issueLabel,
      modelId: l.id,
      action: "D" as const,
      syncGroups: g,
    })),
    ...added.map((l) => ({
      model: MODELS.issueLabel,
      modelId: l.id,
      action: "I" as const,
      syncGroups: g,
      data: toSyncedIssueLabel(l),
    })),
    { model: MODELS.label, modelId: fromId, action: "D" as const, syncGroups: g },
  ];
}
