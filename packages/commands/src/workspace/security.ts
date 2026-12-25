import { schema } from "@clyra/db";
import {
  LOGIN_METHODS,
  type LoginMethod,
  loginMethodAllowed,
  readWorkspaceFeatures,
  readWorkspaceSecurity,
  updateFeaturesSchema,
  updateSecuritySchema,
  type WorkspaceFeatures,
  type WorkspaceSecurity,
} from "@clyra/domain";
import { eq } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import { requireRole } from "../shared/access.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

/** Workspace security settings (Settings → Administration → Security). Owners and admins. */
export async function getSecuritySettings(
  ctx: CommandContext,
  workspaceId: string,
): Promise<WorkspaceSecurity> {
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin"]);
  const [ws] = await ctx.db
    .select({ security: schema.workspace.security })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  return readWorkspaceSecurity(ws?.security);
}

/**
 * Change security settings. Audited with the before and after values. A change to who may sign
 * in takes effect at once: every open sync connection of the workspace re-checks its access.
 */
export async function updateSecuritySettings(
  ctx: CommandContext,
  workspaceId: string,
  input: unknown,
): Promise<WorkspaceSecurity> {
  const patch = parse(updateSecuritySchema, input);
  return ctx.db.transaction(async (tx) => {
    const role = await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [ws] = await tx
      .select({ security: schema.workspace.security })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId))
      .for("update");
    const before = readWorkspaceSecurity(ws?.security);
    const after: WorkspaceSecurity = { ...before, ...patch };
    if (after.allowedLoginMethods)
      after.allowedLoginMethods = LOGIN_METHODS.filter((m) =>
        after.allowedLoginMethods?.includes(m),
      );
    // Owners can't lock themselves out (they always pass); an admin could, so refuse that.
    const mine = (LOGIN_METHODS as readonly string[]).includes(ctx.loginMethod ?? "")
      ? (ctx.loginMethod as LoginMethod)
      : null;
    if (ctx.loginMethod !== undefined && !loginMethodAllowed(after, role, mine))
      throw new CommandError(
        "validation",
        "These settings would sign you out. Allow the method you signed in with first.",
        "allowedLoginMethods",
      );
    await tx
      .update(schema.workspace)
      .set({ security: after, updatedAt: new Date() })
      .where(eq(schema.workspace.id, workspaceId));
    const changed = (Object.keys(after) as (keyof WorkspaceSecurity)[]).filter(
      (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
    );
    if (changed.length === 0) return after;
    await audit(tx, ctx, workspaceId, "security.settings_changed", {
      from: Object.fromEntries(changed.map((k) => [k, before[k]])),
      to: Object.fromEntries(changed.map((k) => [k, after[k]])),
    });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: "group",
          modelId: workspaceId,
          action: "G",
          syncGroups: [groups.workspace(workspaceId)],
          data: { reason: "security" },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return after;
  });
}

/**
 * Turn workspace features on or off (Settings → Initiatives…). Owners and admins; audited.
 * Members pick the change up with their next /me (the navigation reads it there).
 */
export async function updateWorkspaceFeatures(
  ctx: CommandContext,
  workspaceId: string,
  input: unknown,
): Promise<WorkspaceFeatures> {
  const patch = parse(updateFeaturesSchema, input);
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [ws] = await tx
      .select({ features: schema.workspace.features })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId))
      .for("update");
    const before = readWorkspaceFeatures(ws?.features);
    const after: WorkspaceFeatures = { ...before, ...patch };
    const changed = (Object.keys(after) as (keyof WorkspaceFeatures)[]).filter(
      (k) => before[k] !== after[k],
    );
    if (changed.length === 0) return after;
    await tx
      .update(schema.workspace)
      .set({ features: after, updatedAt: new Date() })
      .where(eq(schema.workspace.id, workspaceId));
    await audit(tx, ctx, workspaceId, "workspace.features_changed", {
      from: Object.fromEntries(changed.map((k) => [k, before[k]])),
      to: Object.fromEntries(changed.map((k) => [k, after[k]])),
    });
    return after;
  });
}
