import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "#/shared/lib/api.ts";
import type { InvitationPreview } from "#/shared/lib/queries.ts";

/** Public preview of an invitation link; null when the token is unknown. */
export const invitationQuery = (token: string) =>
  queryOptions({
    queryKey: ["invitation", token],
    queryFn: async (): Promise<InvitationPreview | null> => {
      try {
        return (
          await api<{ invitation: InvitationPreview }>(
            `/api/invitations/${encodeURIComponent(token)}`,
          )
        ).invitation;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    staleTime: 0,
  });

export type AcceptResult = {
  workspace: { id: string; urlKey: string; name: string };
  joined: boolean;
};

export function acceptInvitation(by: { token: string } | { invitationId: string }) {
  return api<AcceptResult>("/api/v1/invitations/accept", { body: by });
}

export const declineInvitation = (invitationId: string) =>
  api(`/api/v1/invitations/${invitationId}/decline`, { method: "POST" });
