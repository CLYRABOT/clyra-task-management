import type { PinTeamResourceInput, SyncedTeamResource } from "@clyra/domain";
import { api } from "#/shared/lib/api.ts";

/** Pins go over REST; the row comes back to every team member through sync. */
export const pinTeamResource = (workspaceId: string, teamId: string, input: PinTeamResourceInput) =>
  api<{ resource: SyncedTeamResource }>(
    `/api/v1/workspaces/${workspaceId}/teams/${teamId}/resources`,
    { method: "POST", body: input },
  );

export const unpinTeamResource = (workspaceId: string, teamId: string, resourceId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/resources/${resourceId}`, {
    method: "DELETE",
  });
