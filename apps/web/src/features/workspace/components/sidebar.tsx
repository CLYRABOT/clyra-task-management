import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@clyra/ui/components/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { cn } from "@clyra/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { Link, type LinkProps, useNavigate, useParams } from "@tanstack/react-router";
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Ellipsis,
  Inbox,
  Layers,
  LogOut,
  Palette,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
  Target,
  UserRound,
  Users,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  clearLocalDocs,
  disposeEngines,
  openCreateIssue,
  TeamIcon,
  useIssues,
  useTeams,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { authClient } from "#/shared/lib/auth-client.ts";
import { initials } from "#/shared/lib/queries.ts";
import { setShell } from "#/shared/lib/shell-store.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { type CurrentWorkspace, useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ThemeSheet } from "./theme-sheet.tsx";

function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await authClient.signOut();
    // Nothing of this account stays in the browser: sync replicas and local document copies.
    disposeEngines();
    await clearLocalDocs();
    queryClient.clear();
    await navigate({ to: "/login" });
  };
}

function WorkspaceLogo({
  workspace,
  className,
}: {
  workspace: CurrentWorkspace;
  className?: string;
}) {
  return workspace.logoUrl ? (
    <img
      src={workspace.logoUrl}
      alt=""
      className={cn("size-5 shrink-0 rounded-md object-cover", className)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md bg-primary text-[10px] font-semibold text-primary-foreground",
        className,
      )}
    >
      {initials(workspace.name).slice(0, 1)}
    </span>
  );
}

function WorkspaceSwitcher() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const signOut = useSignOut();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Workspace: ${workspace.name}`}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-sidebar-accent"
        >
          <WorkspaceLogo workspace={workspace} />
          <span className="truncate text-[13px] font-semibold">{workspace.name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
          {me.user.email}
        </DropdownMenuLabel>
        {me.workspaces.map((w) => (
          <DropdownMenuItem key={w.id} asChild className="gap-2 text-[13px]">
            <Link to="/$workspace" params={{ workspace: w.urlKey }}>
              <WorkspaceLogo workspace={w} />
              <span className="truncate">{w.name}</span>
              {w.id === workspace.id && <Check className="ml-auto size-3.5" aria-hidden="true" />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="gap-2 text-[13px]">
          <Link to="/$workspace/settings" params={{ workspace: workspace.urlKey }}>
            <Settings aria-hidden="true" /> Workspace settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 text-[13px]" onSelect={() => void signOut()}>
          <LogOut aria-hidden="true" /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const navItemClass =
  "group/nav flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50";
const activeClass = "bg-sidebar-accent font-medium text-sidebar-foreground";

function NavLink({
  icon,
  label,
  count,
  badge,
  className,
  ...link
}: LinkProps & {
  icon: ReactNode;
  label: string;
  count?: number;
  /** Highlighted count (unread). */
  badge?: number;
  className?: string;
}) {
  return (
    <Link
      {...link}
      className={cn(navItemClass, className)}
      activeProps={{ className: activeClass }}
      activeOptions={{ includeSearch: false }}
      onClick={() => setShell({ mobileNavOpen: false })}
    >
      {icon}
      <span className="truncate">{label}</span>
      {badge ? (
        <span className="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
          {badge}
        </span>
      ) : count !== undefined ? (
        <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">{count}</span>
      ) : null}
    </Link>
  );
}

function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="group/section flex h-7 items-center pr-1">
        <CollapsibleTrigger className="flex h-6 flex-1 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
          {title}
          <ChevronRight
            className={cn("size-3 transition-transform", open && "rotate-90")}
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent className="flex flex-col gap-px">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function TeamNav({ team, workspace }: { team: SyncedTeam; workspace: CurrentWorkspace }) {
  const { teamKey } = useParams({ strict: false });
  const [open, setOpen] = useState(true);
  const all = useIssues({ workspaceId: workspace.id, teamId: team.id });
  const active = useIssues({
    workspaceId: workspace.id,
    teamId: team.id,
    stateTypes: ["unstarted", "started"],
  });
  const backlog = useIssues({
    workspaceId: workspace.id,
    teamId: team.id,
    stateTypes: ["backlog"],
  });
  const current = teamKey?.toLowerCase() === team.key.toLowerCase();
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        className={cn(navItemClass, "w-full", current && !open && activeClass)}
        aria-label={`${team.name} team`}
      >
        <TeamIcon team={team} />
        <span className="truncate font-medium">{team.name}</span>
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-px flex flex-col gap-px pl-4">
        <NavLink
          to="/$workspace/team/$teamKey/$view"
          params={{ ...params, view: "all" }}
          icon={<Layers className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Issues"
          count={all.length}
        />
        <NavLink
          to="/$workspace/team/$teamKey/$view"
          params={{ ...params, view: "active" }}
          icon={<CircleDot className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Active"
          count={active.length}
        />
        <NavLink
          to="/$workspace/team/$teamKey/$view"
          params={{ ...params, view: "backlog" }}
          icon={
            <span
              aria-hidden="true"
              className="size-3.5 shrink-0 rounded-full border-[1.5px] border-dashed border-current opacity-80"
            />
          }
          label="Backlog"
          count={backlog.length}
        />
        {/* Shown before cycles are on too, so the page can offer to turn them on. */}
        <NavLink
          to="/$workspace/team/$teamKey/cycles"
          params={params}
          icon={<RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Cycles"
        />
        <NavLink
          to="/$workspace/team/$teamKey/projects"
          params={params}
          icon={<Box className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Projects"
        />
        <NavLink
          to="/$workspace/team/$teamKey/settings"
          params={params}
          icon={<Settings className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Team settings"
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function UserMenu() {
  const me = useMe();
  const signOut = useSignOut();
  const [themesOpen, setThemesOpen] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
      <UserAvatar name={me.user.name} image={me.user.image} className="size-6" />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[13px] font-medium">{me.user.name}</div>
        <div className="truncate text-[11px] text-muted-foreground">{me.user.email}</div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label="Account menu"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-48">
          <DropdownMenuItem className="gap-2 text-[13px]" onSelect={() => setThemesOpen(true)}>
            <Palette aria-hidden="true" /> Themes
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2 text-[13px]" onSelect={() => void signOut()}>
            <LogOut aria-hidden="true" /> Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ThemeSheet open={themesOpen} onOpenChange={setThemesOpen} />
    </div>
  );
}

/** Sidebar body; the shell renders it fixed on desktop and inside a sheet on mobile. */
export function Sidebar({ onCollapse }: { onCollapse?: () => void }) {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const mine = useIssues({
    workspaceId: workspace.id,
    assigneeId: me.user.id,
    stateTypes: ["unstarted", "started"],
  });
  const ws = { workspace: workspace.urlKey };

  return (
    <div className="flex h-full flex-col gap-3 px-2 pt-2 pb-2">
      <div className="flex items-center gap-1">
        <WorkspaceSwitcher />
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground"
          aria-label="New issue"
          onClick={() => openCreateIssue()}
        >
          <SquarePen className="size-4" aria-hidden="true" />
        </Button>
        {onCollapse && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label="Collapse sidebar"
            onClick={onCollapse}
          >
            <PanelLeft className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      <button
        type="button"
        className="flex h-8 items-center gap-2 rounded-md border bg-background px-2 text-[13px] text-muted-foreground shadow-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label="Search"
      >
        <Search className="size-3.5" aria-hidden="true" />
        Search
        <Kbd className="ml-auto h-[18px] border bg-subtle px-1 text-[10px]">⌘K</Kbd>
      </button>

      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        <div className="flex flex-col gap-px">
          <NavLink
            to="/$workspace/inbox"
            params={ws}
            icon={<Inbox className="size-4 shrink-0" aria-hidden="true" />}
            label="Inbox"
            badge={0}
          />
          <NavLink
            to="/$workspace/my-issues"
            params={ws}
            icon={<UserRound className="size-4 shrink-0" aria-hidden="true" />}
            label="My issues"
            count={mine.length}
          />
        </div>

        <Section title="Teams">
          {teams.map((team) => (
            <TeamNav key={team.id} team={team} workspace={workspace} />
          ))}
        </Section>

        <Section title="Workspace">
          <NavLink
            to="/$workspace/projects"
            params={ws}
            icon={<Box className="size-4 shrink-0" aria-hidden="true" />}
            label="Projects"
          />
          {workspace.role !== "guest" && (
            <NavLink
              to="/$workspace/initiatives"
              params={ws}
              icon={<Target className="size-4 shrink-0" aria-hidden="true" />}
              label="Initiatives"
            />
          )}
          <NavLink
            to="/$workspace/members"
            params={ws}
            icon={<Users className="size-4 shrink-0" aria-hidden="true" />}
            label="Members"
          />
          <NavLink
            to="/$workspace/settings"
            params={ws}
            icon={<Settings className="size-4 shrink-0" aria-hidden="true" />}
            label="Settings"
          />
        </Section>
      </nav>

      <UserMenu />
    </div>
  );
}
