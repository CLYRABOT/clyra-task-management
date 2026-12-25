import { schema } from "@clyra/db";
import {
  canCreateTeam,
  newId,
  readWorkspaceFeatures,
  type TeamInput,
  teamSchema,
  urlKeySchema,
  type WorkspaceInput,
  workspaceSchema,
} from "@clyra/domain";
import { eq } from "drizzle-orm";
import { isUniqueViolation, requireRole } from "./access.ts";
import type { CommandContext } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedState, toSyncedTeam, toSyncedUser } from "./models.ts";
import { refuseTakenKey } from "./states.ts";
import { appendSyncActions, groups } from "./sync.ts";
import { parse } from "./validate.ts";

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

export async function createTeam(ctx: CommandContext, workspaceId: string, input: TeamInput) {
  const data = parse(teamSchema, input);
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
      const states = DEFAULT_STATES.map((s, position) => ({
        id: newId(),
        workspaceId,
        teamId: id,
        position,
        ...s,
      }));
      await tx.insert(schema.workflowState).values(states);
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
            syncGroups: [groups.workspace(workspaceId)],
            data: { teamId: id },
          },
          {
            model: MODELS.team,
            modelId: id,
            action: "I",
            syncGroups: [groups.workspace(workspaceId)],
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
        ],
        ctx.clientTxId ?? null,
      );
      return team;
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "A team with this key already exists", "key");
    throw e;
  }
}
