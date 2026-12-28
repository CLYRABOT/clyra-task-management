import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { onInvitationsChanged, useSyncStatus } from "#/features/issues/index.ts";
import { meQuery } from "#/shared/lib/queries.ts";

/**
 * Keeps invitations current while a workspace is open: the server nudges, we refetch. They
 * aren't in the sync stream, because an invitee isn't a member of that workspace yet.
 */
export function useLiveInvitations(workspaceId: string) {
  const queryClient = useQueryClient();
  const online = useSyncStatus(workspaceId).connection === "online";
  useEffect(
    () =>
      onInvitationsChanged((scope, from) => {
        if (scope === "mine") return void queryClient.invalidateQueries(meQuery);
        for (const key of ["workspace-invitations", "workspace-members", "invitable"])
          void queryClient.invalidateQueries({ queryKey: [key, from] });
      }),
    [queryClient],
  );
  // Nudges sent while we were disconnected are gone, so catch up on every connect.
  useEffect(() => {
    if (online) void queryClient.invalidateQueries(meQuery);
  }, [online, queryClient]);
}
