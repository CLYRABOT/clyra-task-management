import { LOGIN_METHOD_LABELS, type LoginMethod } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Logo } from "@clyra/ui/components/logo";
import { Link } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useMe } from "#/shared/lib/use-me.ts";
import type { CurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useSignOut } from "../use-sign-out.ts";

/**
 * Shown instead of a workspace that refuses the way this session signed in (W2). The account is
 * still a member: signing in again with an allowed method opens the workspace.
 */
export function LoginMethodBlocked({ workspace }: { workspace: CurrentWorkspace }) {
  const me = useMe();
  const signOut = useSignOut();
  const allowed = (workspace.loginBlocked?.allowedMethods ?? []) as LoginMethod[];
  const other = me.workspaces.find((w) => w.id !== workspace.id && !w.loginBlocked);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <Logo className="h-6" />
      <div className="flex max-w-sm flex-col items-center gap-3">
        <KeyRound className="size-6 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-lg font-semibold">Sign in with an allowed method</h1>
        <p className="text-sm text-muted-foreground">
          {workspace.name} only allows these sign-in methods. Sign out, then sign in again with one
          of them.
        </p>
        <ul aria-label="Allowed sign-in methods" className="flex flex-wrap justify-center gap-2">
          {allowed.map((m) => (
            <li key={m} className="rounded-md border px-2 py-1 text-[13px]">
              {LOGIN_METHOD_LABELS[m] ?? m}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col items-center gap-2">
        <Button onClick={() => void signOut()}>Sign out</Button>
        {other && (
          <Button asChild variant="ghost" size="sm">
            <Link to="/$workspace" params={{ workspace: other.urlKey }}>
              Go to {other.name}
            </Link>
          </Button>
        )}
      </div>
    </main>
  );
}
