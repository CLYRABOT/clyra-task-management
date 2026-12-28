import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { meQuery, type PendingInvitation } from "#/shared/lib/queries.ts";
import { acceptInvitation, declineInvitation } from "../api.ts";
import { WorkspaceAvatar } from "./workspace-avatar.tsx";

/** Invitations to other workspaces, answered right in the inbox. */
export function InboxInvitations({ invitations }: { invitations: PendingInvitation[] }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);

  async function answer(inv: PendingInvitation, join: boolean) {
    setBusy(`${inv.id}:${join}`);
    try {
      if (join) await acceptInvitation({ invitationId: inv.id });
      else await declineInvitation(inv.id);
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      toast.success(
        join ? `You joined ${inv.workspace.name}` : `Declined to join ${inv.workspace.name}`,
      );
      if (join) await navigate({ to: "/$workspace", params: { workspace: inv.workspace.urlKey } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try again.");
      // It may have been revoked or have expired meanwhile.
      void queryClient.invalidateQueries(meQuery);
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul aria-label="Invitations" className="shrink-0">
      {invitations.map((inv) => (
        <li key={inv.id} className="flex items-start gap-2.5 border-b px-3 py-3">
          <span className="relative mt-0.5 shrink-0">
            <UserAvatar
              id={inv.inviterId}
              name={inv.inviterName}
              image={inv.inviterImage}
              className="size-8"
            />
            <WorkspaceAvatar
              name={inv.workspace.name}
              logoUrl={inv.workspace.logoUrl}
              className="absolute -right-1 -bottom-1 size-4 rounded text-[9px] ring-2 ring-background"
            />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div>
              <p className="text-[13px] font-medium break-words">
                {inv.inviterName} invited you to join {inv.workspace.name}
              </p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {inv.canJoin
                  ? `You'll join as ${inv.role === "admin" ? "an admin" : `a ${inv.role}`}.`
                  : `To join, open your invitation link. Ask ${inv.inviterName} to send it to you.`}
              </p>
            </div>
            {inv.canJoin && (
              <div className="flex gap-2">
                <Button size="sm" disabled={busy !== null} onClick={() => void answer(inv, true)}>
                  {busy === `${inv.id}:true` && <Spinner />}
                  Join
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void answer(inv, false)}
                >
                  {busy === `${inv.id}:false` && <Spinner />}
                  Decline
                </Button>
              </div>
            )}
          </div>
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}
