import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import { Logo } from "@clyra/ui/components/logo";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { type InvitationPreview, meQuery, stepPath } from "#/shared/lib/queries.ts";
import { acceptInvitation, invitationQuery } from "./api.ts";
import { WorkspaceAvatar } from "./components/workspace-avatar.tsx";

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-subtle px-4">
      <header className="pt-12 pb-8">
        <Logo orientation="stacked" />
      </header>
      <main className="w-full max-w-[420px] rounded-2xl border bg-background p-8 shadow-sm">
        {children}
      </main>
    </div>
  );
}

function Problem({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <Frame>
      <div className="flex flex-col items-center gap-3 text-center">
        <CircleAlert className="size-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="mt-2">
          {action ?? (
            <Link to="/" className="text-sm font-medium text-primary hover:underline">
              Go to Clyra
            </Link>
          )}
        </div>
      </div>
    </Frame>
  );
}

/** Landing page for emailed invitation links: /invite/:token */
export function InvitePage({ token }: { token: string }) {
  const invitation = useQuery(invitationQuery(token));
  const me = useQuery(meQuery);

  if (invitation.isPending || me.isPending) {
    return (
      <Frame>
        <div className="flex justify-center py-8">
          <Spinner className="size-5" />
        </div>
      </Frame>
    );
  }
  const inv = invitation.data;
  if (!inv) {
    return (
      <Problem
        title="Invitation not found"
        body="This invitation link isn't valid. Check that you copied the whole link."
      />
    );
  }
  if (inv.status === "revoked") {
    return (
      <Problem
        title="Invitation revoked"
        body={`This invitation to ${inv.workspace.name} was withdrawn. Ask ${inv.inviterName} for a new one.`}
      />
    );
  }
  if (inv.status === "expired") {
    return (
      <Problem
        title="Invitation expired"
        body={`Invitations last 7 days. Ask ${inv.inviterName} to invite you to ${inv.workspace.name} again.`}
      />
    );
  }
  if (inv.status === "accepted") {
    const member = me.data?.workspaces.some((w) => w.id === inv.workspace.id);
    return (
      <Problem
        title="Invitation already used"
        body={
          member
            ? `You're already a member of ${inv.workspace.name}.`
            : "This invitation has already been accepted."
        }
        action={
          member ? (
            <Button asChild>
              <Link to="/$workspace" params={{ workspace: inv.workspace.urlKey }}>
                Open {inv.workspace.name}
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }
  return <PendingInvite token={token} inv={inv} signedInAs={me.data?.user.email ?? null} />;
}

function PendingInvite({
  token,
  inv,
  signedInAs,
}: {
  token: string;
  inv: InvitationPreview;
  signedInAs: string | null;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const back = `/invite/${token}`;
  const matches = signedInAs?.toLowerCase() === inv.email.toLowerCase();

  async function join() {
    setBusy(true);
    try {
      await acceptInvitation({ token });
      const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      toast.success(`Welcome to ${inv.workspace.name}`);
      if (me) await navigate({ href: stepPath(me) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't accept the invitation");
      setBusy(false);
    }
  }

  async function switchAccount() {
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/login", search: { redirect: back, email: inv.email } });
  }

  return (
    <Frame>
      <div className="flex flex-col items-center text-center">
        <WorkspaceAvatar
          name={inv.workspace.name}
          logoUrl={inv.workspace.logoUrl}
          className="size-14 rounded-xl text-lg"
        />
        <h1 className="mt-5 text-xl font-semibold tracking-tight">Join {inv.workspace.name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{inv.inviterName}</span> invited you to
          collaborate in {inv.workspace.name} on Clyra.
        </p>
        <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <span>{inv.email}</span>
          <Badge variant="secondary" className="capitalize">
            {inv.role}
          </Badge>
        </div>
      </div>

      <div className="mt-8 flex flex-col gap-2">
        {signedInAs === null ? (
          <>
            <Button size="lg" asChild>
              <Link to="/signup" search={{ redirect: back, email: inv.email }}>
                Create account and join
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link to="/login" search={{ redirect: back, email: inv.email }}>
                I already have an account
              </Link>
            </Button>
          </>
        ) : matches ? (
          <Button size="lg" disabled={busy} onClick={() => void join()}>
            {busy && <Spinner />}
            Join {inv.workspace.name}
          </Button>
        ) : (
          <>
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm">
              You're signed in as <span className="font-medium">{signedInAs}</span>, but this
              invitation is for <span className="font-medium">{inv.email}</span>.
            </p>
            <Button size="lg" variant="outline" onClick={() => void switchAccount()}>
              Sign in as {inv.email}
            </Button>
          </>
        )}
      </div>
    </Frame>
  );
}
