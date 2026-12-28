import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MailWarning } from "lucide-react";
import { useState } from "react";
import { ApiError } from "#/shared/lib/api.ts";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery, type InvitationPreview, meQuery, stepPath } from "#/shared/lib/queries.ts";
import { acceptInvitation } from "../api.ts";
import { WorkspaceAvatar } from "./workspace-avatar.tsx";

/** Pending invitations for the signed-in user, offered during onboarding. */
export function JoinWorkspaces({
  invitations,
  email,
}: {
  invitations: InvitationPreview[];
  email: string;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const accountEmails = useQuery(configQuery).data?.accountEmails ?? true;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [needsVerify, setNeedsVerify] = useState(false);

  async function join(inv: InvitationPreview) {
    setBusyId(inv.id);
    try {
      await acceptInvitation({ invitationId: inv.id });
      const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      toast.success(`You joined ${inv.workspace.name}`);
      if (me) await navigate({ href: stepPath(me) });
    } catch (e) {
      if (e instanceof ApiError && e.field === "email_unverified") setNeedsVerify(true);
      else toast.error(e instanceof Error ? e.message : "Couldn't join the workspace");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">You've been invited</p>
      <ul className="flex flex-col gap-2">
        {invitations.map((inv) => (
          <li key={inv.id} className="flex items-center gap-3 rounded-lg border p-3">
            <WorkspaceAvatar name={inv.workspace.name} logoUrl={inv.workspace.logoUrl} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{inv.workspace.name}</span>
                <Badge variant="secondary" className="capitalize">
                  {inv.role}
                </Badge>
              </div>
              <p className="truncate text-xs text-muted-foreground">Invited by {inv.inviterName}</p>
            </div>
            <Button size="sm" disabled={busyId !== null} onClick={() => void join(inv)}>
              {busyId === inv.id && <Spinner />}
              Join
            </Button>
          </li>
        ))}
      </ul>
      {needsVerify && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <MailWarning className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div className="flex flex-col gap-2">
            <p>
              Confirm it's your email first. Open the invitation link we emailed to{" "}
              <span className="font-medium">{email}</span>
              {accountEmails ? ", or verify your address." : "."}
            </p>
            {accountEmails && (
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={async () => {
                  const res = await authClient.sendVerificationEmail({
                    email,
                    callbackURL: "/onboarding/workspace",
                  });
                  if (res.error) toast.error(res.error.message ?? "Couldn't send the email");
                  else toast.success("Verification email sent");
                }}
              >
                Send verification email
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
