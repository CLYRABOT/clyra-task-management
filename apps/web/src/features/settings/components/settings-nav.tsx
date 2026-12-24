import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  Bell,
  Building2,
  KeyRound,
  type LucideIcon,
  Palette,
  ScrollText,
  ShieldCheck,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

type Item = {
  to:
    | "/$workspace/settings/profile"
    | "/$workspace/settings/preferences"
    | "/$workspace/settings/notifications"
    | "/$workspace/settings/account-security"
    | "/$workspace/settings/workspace"
    | "/$workspace/settings/members"
    | "/$workspace/settings/teams"
    | "/$workspace/settings/security"
    | "/$workspace/settings/audit-log";
  label: string;
  icon: LucideIcon;
};

const ACCOUNT: Item[] = [
  { to: "/$workspace/settings/profile", label: "Profile", icon: UserRound },
  { to: "/$workspace/settings/preferences", label: "Preferences", icon: Palette },
  { to: "/$workspace/settings/notifications", label: "Notifications", icon: Bell },
  { to: "/$workspace/settings/account-security", label: "Security & access", icon: KeyRound },
];

const ADMIN: Item[] = [
  { to: "/$workspace/settings/workspace", label: "Workspace", icon: Building2 },
  { to: "/$workspace/settings/members", label: "Members", icon: Users },
  { to: "/$workspace/settings/teams", label: "Teams", icon: UsersRound },
  { to: "/$workspace/settings/security", label: "Security", icon: ShieldCheck },
  { to: "/$workspace/settings/audit-log", label: "Audit log", icon: ScrollText },
];

export const isWorkspaceAdmin = (role: string) => role === "owner" || role === "admin";

function Group({ title, items }: { title: string; items: Item[] }) {
  const workspace = useCurrentWorkspace();
  return (
    <div className="flex shrink-0 gap-0.5 md:flex-col">
      <h2 className="hidden px-2 pt-3 pb-1 text-[11px] font-medium text-muted-foreground uppercase tracking-wide md:block">
        {title}
      </h2>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          params={{ workspace: workspace.urlKey }}
          className={cn(
            "flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
          )}
          activeProps={{
            className: "bg-accent font-medium text-foreground",
            "aria-current": "page",
          }}
        >
          <item.icon className="size-4 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">{item.label}</span>
        </Link>
      ))}
    </div>
  );
}

/**
 * Settings sections. Administration shows only to owners and admins; the server enforces the
 * same rule on every admin endpoint. The audit log is for owners only.
 */
export function SettingsNav() {
  const workspace = useCurrentWorkspace();
  const admin = isWorkspaceAdmin(workspace.role);
  const adminItems = ADMIN.filter((i) => i.label !== "Audit log" || workspace.role === "owner");
  return (
    <nav
      aria-label="Settings"
      className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2 md:w-56 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 md:py-3"
    >
      <Group title="Account" items={ACCOUNT} />
      {admin && <Group title="Administration" items={adminItems} />}
    </nav>
  );
}
