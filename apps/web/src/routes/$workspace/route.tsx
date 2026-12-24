import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";
import { requireSession } from "#/features/auth/index.ts";
import { ensureWorkspaceData } from "#/features/issues/index.ts";
import {
  AppShell,
  LoginMethodBlocked,
  ShellSkeleton,
  WorkspaceNotFound,
} from "#/features/workspace/index.ts";
import { stepPath } from "#/shared/lib/queries.ts";

export const Route = createFileRoute("/$workspace")({
  ssr: false,
  beforeLoad: async ({ context, params }) => {
    const me = await requireSession(context.queryClient);
    const workspace = me.workspaces.find((w) => w.urlKey === params.workspace);
    if (!workspace) {
      // Mid-onboarding users have no workspace yet: send them back to their step.
      if (me.onboarding.step !== "done") throw redirect({ href: stepPath(me) });
      throw notFound();
    }
    // Its data would be refused too: the component shows how to get back in instead.
    if (workspace.loginBlocked) return { me, workspace };
    // The shell and every page read the workspace's data synchronously from the local store.
    await ensureWorkspaceData(workspace.id, me);
    return { me, workspace };
  },
  pendingComponent: ShellSkeleton,
  notFoundComponent: WorkspaceNotFound,
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { workspace } = Route.useRouteContext();
  if (workspace.loginBlocked) return <LoginMethodBlocked workspace={workspace} />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
