import { schema } from "@clyra/db";
import {
  type Preferences,
  type PreferencesPatch,
  type ProfileInput,
  preferencesPatchSchema,
  profileSchema,
  readPreferences,
  type TimeZoneInput,
  timeZoneSchema,
} from "@clyra/domain";
import { eq } from "drizzle-orm";
import type { CommandContext } from "./context.ts";
import { CommandError } from "./errors.ts";
import { MODELS, toSyncedUser } from "./models.ts";
import { appendSyncActions, groups } from "./sync.ts";
import { parse } from "./validate.ts";

export async function updateProfile(ctx: CommandContext, input: ProfileInput) {
  const data = parse(profileSchema, input);
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.user)
      .set({
        name: `${data.firstName} ${data.lastName}`,
        ...(data.image !== undefined ? { image: data.image } : {}),
        productUpdates: data.productUpdates,
        profileCompletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(schema.user.id, ctx.principalId))
      .returning();
    if (!row) throw new CommandError("not_found", "User not found");
    // Teammates see this person's name and avatar through each workspace's sync stream.
    const memberships = await tx
      .select({ workspaceId: schema.member.workspaceId, role: schema.member.role })
      .from(schema.member)
      .where(eq(schema.member.principalId, ctx.principalId))
      .orderBy(schema.member.workspaceId);
    for (const m of memberships) {
      await appendSyncActions(
        tx,
        m.workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.user,
            modelId: ctx.principalId,
            action: "U",
            syncGroups: [groups.workspace(m.workspaceId)],
            data: toSyncedUser({ ...m, principalId: ctx.principalId }, row),
          },
        ],
        ctx.clientTxId ?? null,
      );
    }
    return row;
  });
}

/**
 * Record the time zone the user's browser reports, so teammates can see their local time. Only
 * a change writes and syncs.
 */
export async function updateTimeZone(ctx: CommandContext, input: TimeZoneInput) {
  const { timeZone } = parse(timeZoneSchema, input);
  return ctx.db.transaction(async (tx) => {
    const [current] = await tx
      .select({ timeZone: schema.user.timeZone })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId))
      .for("update");
    if (!current) throw new CommandError("not_found", "User not found");
    if (current.timeZone === timeZone) return { timeZone };
    await tx
      .update(schema.user)
      .set({ timeZone, updatedAt: new Date() })
      .where(eq(schema.user.id, ctx.principalId));
    const memberships = await tx
      .select({ workspaceId: schema.member.workspaceId })
      .from(schema.member)
      .where(eq(schema.member.principalId, ctx.principalId))
      .orderBy(schema.member.workspaceId);
    for (const m of memberships)
      await appendSyncActions(
        tx,
        m.workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.user,
            modelId: ctx.principalId,
            action: "U",
            syncGroups: [groups.workspace(m.workspaceId)],
            data: { timeZone },
          },
        ],
        ctx.clientTxId ?? null,
      );
    return { timeZone };
  });
}

/** Merge a partial change into the user's appearance settings and return the full set. */
export async function updatePreferences(
  ctx: CommandContext,
  input: PreferencesPatch,
): Promise<Preferences> {
  const patch = parse(preferencesPatchSchema, input);
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ preferences: schema.user.preferences })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId))
      .for("update");
    if (!row) throw new CommandError("not_found", "User not found");
    const next = { ...readPreferences(row.preferences), ...patch };
    await tx
      .update(schema.user)
      .set({ preferences: next, updatedAt: new Date() })
      .where(eq(schema.user.id, ctx.principalId));
    return next;
  });
}
