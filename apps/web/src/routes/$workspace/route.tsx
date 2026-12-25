import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";
import { requireSession } from "#/features/auth/index.ts";
import { ensureWorkspaceData } from "#/features/issues/index.ts";
import {
  AppShell,
  LoginMethodBlocked,
  ShellLoading,
  WorkspaceNotFound,
} from "#/features/workspace/index.ts";
import { type Me, meQuery, stepPath } from "#/shared/lib/queries.ts";

/** A document page: the one place someone outside the workspace may land (public pages, DOC21). */
const DOCUMENT_PATH = /^\/[^/]+\/document\/[^/]+\/?$/;

type WorkspaceContext = { me: Me; workspace: Me["workspaces"][number]; outsider: false };

export const Route = createFileRoute("/$workspace")({
  ssr: false,
  beforeLoad: async ({ context, params, location }) => {
    // Visitors and other workspaces' members get a published document's public view instead of
    // the sign-in page or a not-found. Only the document route reads `outsider`, and it then
    // renders nothing that needs `me` or `workspace`.
    if (DOCUMENT_PATH.test(location.pathname)) {
      const who = await context.queryClient.fetchQuery(meQuery);
      if (!who?.workspaces.some((w) => w.urlKey === params.workspace))
        return { outsider: true } as unknown as WorkspaceContext;
    }
    const me = await requireSession(context.queryClient);
    const workspace = me.workspaces.find((w) => w.urlKey === params.workspace);
    if (!workspace) {
      // Mid-onboarding users have no workspace yet: send them back to their step.
      if (me.onboarding.step !== "done") throw redirect({ href: stepPath(me) });
      throw notFound();
    }
    // Its data would be refused too: the component shows how to get back in instead.
    if (workspace.loginBlocked) return { me, workspace, outsider: false } as WorkspaceContext;
    // The shell and every page read the workspace's data synchronously from the local store.
    await ensureWorkspaceData(workspace.id, me);
    return { me, workspace, outsider: false } as WorkspaceContext;
  },
  pendingComponent: ShellLoading,
  notFoundComponent: WorkspaceNotFound,
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { workspace, outsider } = Route.useRouteContext();
  if (outsider) return <Outlet />;
  if (workspace.loginBlocked) return <LoginMethodBlocked workspace={workspace} />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
