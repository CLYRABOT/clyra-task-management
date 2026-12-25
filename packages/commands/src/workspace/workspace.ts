import { schema } from "@clyra/db";
import {
  type CreateTeamInput,
  canCreateTeam,
  createTeamSchema,
  newId,
  readWorkspaceFeatures,
  type TeamInput,
  urlKeySchema,
  type WorkspaceInput,
  workspaceSchema,
} from "@clyra/domain";
import { and, asc, eq, isNull } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import { isUniqueViolation, requireRole } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedLabel,
  toSyncedState,
  toSyncedTeam,
  toSyncedUser,
} from "../shared/models.ts";
import { loadActor, teamRowGroups } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { refuseTakenKey } from "../states/index.ts";
import { lockTeamTree, requireTeamParent } from "../team-hierarchy/index.ts";

/** Is a workspace URL free? Returns a suggestion when it isn't. */
export async function checkUrlKey(db: CommandContext["db"], raw: string) {
  const parsed = urlKeySchema.safeParse(raw);
  if (!parsed.success)
    return { available: false, reason: parsed.error.issues[0]?.message ?? "Invalid" };
  const key = parsed.data;
  const taken = async (k: string) =>
    (
      await db
        .select({ id: schema.workspace.id })
        .from(schema.workspace)
        .where(eq(schema.workspace.urlKey, k))
    ).length > 0;
  if (!(await taken(key))) return { available: true as const, key };
  for (let i = 2; i < 50; i++) {
    const candidate = `${key}-${i}`.slice(0, 32);
    if (!(await taken(candidate)))
      return { available: false as const, reason: "Already taken", suggestion: candidate };
  }
  return { available: false as const, reason: "Already taken" };
}

export async function createWorkspace(ctx: CommandContext, input: WorkspaceInput) {
  const data = parse(workspaceSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const id = newId();
      const memberId = newId();
      const [ws] = await tx
        .insert(schema.workspace)
        .values({
          id,
          name: data.name,
          urlKey: data.urlKey,
          logoUrl: data.logoUrl ?? null,
          createdBy: ctx.principalId,
        })
        .returning();
      await tx
        .insert(schema.member)
        .values({ id: memberId, workspaceId: id, principalId: ctx.principalId, role: "owner" });
      const [me] = await tx
        .select({
          name: schema.user.name,
          image: schema.user.image,
          username: schema.user.username,
        })
        .from(schema.user)
        .where(eq(schema.user.id, ctx.principalId));
      await appendSyncActions(tx, id, ctx.principalId, [
        {
          model: "workspace",
          modelId: id,
          action: "I",
          syncGroups: [groups.workspace(id)],
          data: { id, name: data.name, urlKey: data.urlKey, logoUrl: data.logoUrl ?? null },
        },
        {
          model: MODELS.user,
          modelId: ctx.principalId,
          action: "I",
          syncGroups: [groups.workspace(id)],
          data: toSyncedUser({ workspaceId: id, principalId: ctx.principalId, role: "owner" }, me),
        },
      ]);
      return ws;
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "That URL is already taken", "urlKey");
    throw e;
  }
}

/** Default workflow for a new team (design §4.2: reports use `type`, never names). */
const DEFAULT_STATES = [
  { name: "Backlog", type: "backlog", color: "#a1a1aa" },
  { name: "Todo", type: "unstarted", color: "#71717a" },
  { name: "In Progress", type: "started", color: "#f59e0b" },
  { name: "In Review", type: "started", color: "#3b82f6" },
  { name: "Done", type: "completed", color: "#22c55e" },
  { name: "Canceled", type: "canceled", color: "#a1a1aa" },
] as const;

export async function createTeam(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateTeamInput | TeamInput,
) {
  const data = parse(createTeamSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const role = await requireRole(tx, workspaceId, ctx, ["owner", "admin", "member"]);
      const [ws] = await tx
        .select({ features: schema.workspace.features })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, workspaceId));
      if (!canCreateTeam(role, readWorkspaceFeatures(ws?.features)))
        throw new CommandError("forbidden", "Only workspace admins can create teams");
      await refuseTakenKey(tx, workspaceId, data.key, null);
      // A sub-team (T20): the parent must fit, and its creator be on it like every member.
      const parentId = data.parentId ?? null;
      if (parentId) {
        await lockTeamTree(tx, workspaceId);
        await requireTeamParent(tx, workspaceId, "new", parentId);
        const actor = await loadActor(tx, workspaceId, ctx);
        if (!actor.teamIds.has(parentId))
          throw new CommandError("not_found", "Parent team not found", "parentId");
        if (!actor.memberOfTeamIds.has(parentId))
          throw new CommandError("validation", "Join the parent team first", "parentId");
      }
      // Copying settings needs the source team to be one the creator can see.
      let source: typeof schema.team.$inferSelect | undefined;
      if (data.copyFromTeamId) {
        const actor = await loadActor(tx, workspaceId, ctx);
        if (actor.teamIds.has(data.copyFromTeamId))
          [source] = await tx
            .select()
            .from(schema.team)
            .where(eq(schema.team.id, data.copyFromTeamId));
        if (!source) throw new CommandError("not_found", "Team not found", "copyFromTeamId");
      }
      // Nothing under a private parent is visible workspace-wide (T21).
      const isPrivate =
        (data.private ?? false) ||
        (!!parentId &&
          !!(
            await tx
              .select({ private: schema.team.private })
              .from(schema.team)
              .where(eq(schema.team.id, parentId))
          )[0]?.private);
      const id = newId();
      const [team] = await tx
        .insert(schema.team)
        .values({
          id,
          workspaceId,
          name: data.name,
          key: data.key,
          icon: data.icon ?? null,
          color: data.color?.toLowerCase() ?? null,
          private: isPrivate,
          parentId,
          ...(data.timeZone && { timeZone: data.timeZone }),
          ...(source && {
            timeZone: data.timeZone ?? source.timeZone,
            cyclesEnabled: source.cyclesEnabled,
            cycleDurationWeeks: source.cycleDurationWeeks,
            cycleStartDay: source.cycleStartDay,
            cycleCooldownWeeks: source.cycleCooldownWeeks,
            cycleUpcomingCount: source.cycleUpcomingCount,
            cycleAutoAddStarted: source.cycleAutoAddStarted,
            cycleAutoAddCompleted: source.cycleAutoAddCompleted,
            cycleRemoveToBacklog: source.cycleRemoveToBacklog,
            autoCloseParent: source.autoCloseParent,
            autoCloseChildren: source.autoCloseChildren,
            memberManage: source.memberManage,
            settingsManage: source.settingsManage,
            joinPolicy: source.joinPolicy,
          }),
          // Private teams are invite-only.
          ...(isPrivate && { joinPolicy: "invite" as const }),
        })
        .returning();
      const teamMemberId = newId();
      await tx.insert(schema.teamMember).values({
        id: teamMemberId,
        teamId: id,
        principalId: ctx.principalId,
        workspaceId,
        role: "owner",
      });
      const template = source
        ? await tx
            .select({
              name: schema.workflowState.name,
              type: schema.workflowState.type,
              color: schema.workflowState.color,
            })
            .from(schema.workflowState)
            .where(eq(schema.workflowState.teamId, source.id))
            .orderBy(asc(schema.workflowState.position))
        : DEFAULT_STATES;
      const states = template.map((s, position) => ({
        id: newId(),
        workspaceId,
        teamId: id,
        position,
        name: s.name,
        type: s.type,
        color: s.color,
      }));
      await tx.insert(schema.workflowState).values(states);
      const labels = source ? await copyTeamLabels(tx, workspaceId, source.id, id) : [];
      if (!team) throw new Error("insert failed");
      const g = [groups.team(id)];
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          // A new public team is visible to every member: their sessions recompute groups first,
          // so the rows below reach them.
          {
            model: "group",
            modelId: id,
            action: "G",
            // A private team concerns only its creator for now.
            syncGroups: [isPrivate ? groups.user(ctx.principalId) : groups.workspace(workspaceId)],
            data: { teamId: id },
          },
          {
            model: MODELS.team,
            modelId: id,
            action: "I",
            syncGroups: teamRowGroups(team),
            data: toSyncedTeam(team),
          },
          {
            model: MODELS.teamMember,
            modelId: teamMemberId,
            action: "I",
            syncGroups: g,
            data: {
              id: teamMemberId,
              workspaceId,
              teamId: id,
              principalId: ctx.principalId,
              role: "owner",
            },
          },
          ...states.map((s) => ({
            model: MODELS.workflowState,
            modelId: s.id,
            action: "I" as const,
            syncGroups: g,
            data: toSyncedState({ ...s, createdAt: new Date() }),
          })),
          ...labels.map(
            (l): PendingAction => ({
              model: MODELS.label,
              modelId: l.id,
              action: "I",
              syncGroups: g,
              data: toSyncedLabel(l),
            }),
          ),
        ],
        ctx.clientTxId ?? null,
      );
      await audit(tx, ctx, workspaceId, "team.created", {
        teamId: id,
        key: data.key,
        private: Boolean(isPrivate),
        parentId,
      });
      return team;
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "A team with this key already exists", "key");
    throw e;
  }
}

/** Copy a team's own labels (groups first, so labels keep their group) onto a new team. */
async function copyTeamLabels(tx: Tx, workspaceId: string, fromTeamId: string, toTeamId: string) {
  const rows = await tx
    .select()
    .from(schema.label)
    .where(and(eq(schema.label.teamId, fromTeamId), isNull(schema.label.parentId)));
  const children = await tx.select().from(schema.label).where(eq(schema.label.teamId, fromTeamId));
  const ids = new Map(rows.map((l) => [l.id, newId()]));
  const out = [
    ...rows.map((l) => ({
      ...l,
      id: ids.get(l.id) ?? newId(),
      teamId: toTeamId,
      createdAt: new Date(),
    })),
    ...children
      .filter((l) => l.parentId !== null)
      .map((l) => ({
        ...l,
        id: newId(),
        teamId: toTeamId,
        parentId: (l.parentId && ids.get(l.parentId)) ?? null,
        createdAt: new Date(),
      })),
  ].map((l) => ({ ...l, workspaceId }));
  if (out.length) await tx.insert(schema.label).values(out);
  return out;
}
