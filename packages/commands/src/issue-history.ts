import type { schema } from "@clyra/db";
import { MODELS } from "./models.ts";
import { groups, type PendingAction } from "./sync.ts";

/** The sync action for a freshly inserted issue_history row. */
export function historyAction(
  workspaceId: string,
  teamId: string,
  row: typeof schema.issueHistory.$inferInsert,
): PendingAction {
  return {
    model: MODELS.issueHistory,
    modelId: row.id,
    action: "I",
    syncGroups: [groups.team(teamId)],
    data: {
      id: row.id,
      workspaceId,
      issueId: row.issueId,
      actorId: row.actorId ?? null,
      kind: row.kind,
      changes: row.changes ?? {},
      createdAt: new Date().toISOString(),
    },
  };
}
