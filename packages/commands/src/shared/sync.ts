import { schema } from "@clyra/db";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "./context.ts";

export type PendingAction = {
  model: string;
  modelId: string;
  action: "I" | "U" | "D" | "A" | "V" | "G";
  syncGroups: string[];
  data?: Record<string, unknown> | null;
};

/**
 * Append sync actions for one write transaction (design §5.3). Incrementing
 * `workspace.last_sync_id` takes the workspace row lock, which serializes commits per
 * workspace so sync ids become visible in order. NOTIFY is delivered at commit.
 */
export async function appendSyncActions(
  tx: Tx,
  workspaceId: string,
  actorId: string | null,
  actions: PendingAction[],
  clientTxId: string | null = null,
): Promise<number> {
  if (actions.length === 0) return 0;
  const [row] = await tx
    .update(schema.workspace)
    .set({ lastSyncId: sql`${schema.workspace.lastSyncId} + ${actions.length}` })
    .where(eq(schema.workspace.id, workspaceId))
    .returning({ last: schema.workspace.lastSyncId });
  if (!row) throw new Error(`workspace ${workspaceId} not found`);
  const first = row.last - actions.length + 1;
  await tx.insert(schema.syncAction).values(
    actions.map((a, i) => ({
      workspaceId,
      syncId: first + i,
      model: a.model,
      modelId: a.modelId,
      action: a.action,
      syncGroups: a.syncGroups,
      data: a.data ?? null,
      actorId,
      clientTxId,
    })),
  );
  await tx.execute(sql`select pg_notify('sync', ${`${workspaceId}:${row.last}`})`);
  return row.last;
}

export const groups = {
  workspace: (id: string) => `ws:${id}`,
  /** Workspace members other than guests (initiatives). */
  members: (id: string) => `wsm:${id}`,
  team: (id: string) => `team:${id}`,
  user: (id: string) => `user:${id}`,
};
