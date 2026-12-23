import { Button } from "@clyra/ui/components/button";
import { Link } from "@tanstack/react-router";
import { BellOff, Settings, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useUsers } from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

function Placeholder({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle text-muted-foreground shadow-xs">
        {icon}
      </div>
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

export function InboxPage() {
  return (
    <>
      <PageHeader>
        <h1 className="font-medium">Inbox</h1>
      </PageHeader>
      <Placeholder
        icon={<BellOff className="size-5" aria-hidden="true" />}
        title="You're all caught up"
        description="Mentions, assignments and status changes on issues you follow will show up here."
      />
    </>
  );
}

export function MembersPage() {
  const workspace = useCurrentWorkspace();
  const users = useUsers(workspace.id);
  return (
    <>
      <PageHeader>
        <Users className="size-4 text-muted-foreground" aria-hidden="true" />
        <h1 className="font-medium">Members</h1>
      </PageHeader>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-5 py-8">
          <p className="mb-4 text-[13px] text-muted-foreground">
            Sample teammates until member management lands.
          </p>
          <ul className="divide-y rounded-lg border">
            {users.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                <UserAvatar name={u.name} image={u.image} className="size-7" />
                <span className="flex-1 text-[13px] font-medium">{u.name}</span>
                <span className="text-[12px] text-muted-foreground capitalize">{u.role}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

export function SettingsPage() {
  const workspace = useCurrentWorkspace();
  return (
    <>
      <PageHeader>
        <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
        <h1 className="font-medium">Settings</h1>
      </PageHeader>
      <Placeholder
        icon={<Settings className="size-5" aria-hidden="true" />}
        title={`${workspace.name} settings`}
        description="Workspace name, URL, teams and workflow settings are coming soon."
      />
    </>
  );
}

export function WorkspaceNotFound() {
  const me = useMe();
  const first = me.workspaces[0];
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">Workspace not found</h1>
      <p className="text-sm text-muted-foreground">It doesn't exist, or you aren't a member.</p>
      {first && (
        <Button asChild variant="outline" size="sm">
          <Link to="/$workspace" params={{ workspace: first.urlKey }}>
            Go to {first.name}
          </Link>
        </Button>
      )}
    </div>
  );
}
