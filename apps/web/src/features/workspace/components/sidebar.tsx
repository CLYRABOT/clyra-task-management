import type { SyncedTeam } from "@clyra/domain";
import { Badge } from "@clyra/ui/components/badge";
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
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  Archive,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  FileText,
  Inbox,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Target,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { FavoritesNav } from "#/features/favorites/index.ts";
import {
  joinTeamLabel,
  LeaveTeamDialog,
  openCreateIssue,
  TeamIcon,
  useIssues,
  useUnreadNotificationCount,
} from "#/features/issues/index.ts";
import { activeClass, NavLink, navItemClass, Section } from "#/shared/components/sidebar-nav.tsx";
import { MEDIA } from "#/shared/constants/breakpoints.ts";
import { mediaMatches } from "#/shared/hooks/use-media-query.ts";
import { initials, meQuery } from "#/shared/lib/queries.ts";
import { setShell, useShell } from "#/shared/lib/shell-store.ts";
import { formatShortcut, useShortcut } from "#/shared/lib/shortcuts.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { type CurrentWorkspace, useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useSignOut } from "../use-sign-out.ts";
import { ExploringNav } from "./exploring-nav.tsx";
import { useOrderedTeams } from "./team-ordering.ts";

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

/** "G then S" for a menu row, from the same keys the shortcut registry uses. */
const keysLabel = (keys: string) => formatShortcut(keys).join(" then ");

/**
 * App-wide workspace shortcuts: G then S (Preferences), G then K (Workspace settings), O then W
 * (Switch workspace), Alt+Shift+Q (Log out). Mount once in the shell.
 */
export function WorkspaceShortcuts() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const inApp = useShell((s) => s.mode === "app");
  const params = { workspace: workspace.urlKey };
  useShortcut(SHORTCUTS.preferences, () => {
    void navigate({ to: "/$workspace/settings/preferences", params });
  });
  useShortcut(SHORTCUTS.settings, () => {
    void navigate({ to: "/$workspace/settings", params });
  });
  useShortcut(
    SHORTCUTS.switchWorkspace,
    () => {
      // The menu lives in the app sidebar: show it first if it's hidden.
      setShell(
        mediaMatches(MEDIA.md)
          ? { sidebarCollapsed: false, workspaceMenu: "switch" }
          : { mobileNavOpen: true, workspaceMenu: "switch" },
      );
    },
    inApp,
  );
  useShortcut(SHORTCUTS.logOut, () => void signOut());
  return null;
}

const SHORTCUTS = {
  preferences: { id: "go-preferences", keys: "g s", label: "Preferences", group: "Navigation" },
  settings: { id: "go-settings", keys: "g k", label: "Workspace settings", group: "Navigation" },
  switchWorkspace: {
    id: "switch-workspace",
    keys: "o w",
    label: "Switch workspace",
    group: "Navigation",
  },
  logOut: { id: "log-out", keys: "alt+shift+q", label: "Log out", group: "Account" },
} as const;

/** Digits 1–9 open a workspace while the Switch workspace submenu is open. */
function useWorkspaceDigits(open: boolean, urlKeys: string[]) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
      const urlKey = urlKeys[Number(e.key) - 1];
      if (!urlKey) return;
      e.preventDefault();
      setShell({ workspaceMenu: "closed", mobileNavOpen: false });
      void navigate({ to: "/$workspace", params: { workspace: urlKey } });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, urlKeys, navigate]);
}

function WorkspaceMenu() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const signOut = useSignOut();
  const state = useShell((s) => s.workspaceMenu);
  const params = { workspace: workspace.urlKey };
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const invites = me.pendingInvitations.length;
  const urlKeys = useMemo(() => me.workspaces.map((w) => w.urlKey), [me.workspaces]);
  useWorkspaceDigits(state === "switch", urlKeys);
  const close = () => setShell({ workspaceMenu: "closed", mobileNavOpen: false });
  return (
    <DropdownMenu
      open={state !== "closed"}
      onOpenChange={(o) => setShell({ workspaceMenu: o ? "open" : "closed" })}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Workspace: ${workspace.name}`}
          className="mr-auto flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-sidebar-accent"
        >
          <WorkspaceLogo workspace={workspace} />
          <span className="truncate text-[13px] font-semibold">{workspace.name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem asChild className="gap-2 text-[13px]">
          <Link to="/$workspace/settings/preferences" params={params} onClick={close}>
            <SlidersHorizontal aria-hidden="true" /> Preferences…
            <DropdownMenuShortcut>{keysLabel(SHORTCUTS.preferences.keys)}</DropdownMenuShortcut>
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="gap-2 text-[13px]">
          <Link to="/$workspace/settings" params={params} onClick={close}>
            <Settings aria-hidden="true" /> Workspace settings
            <DropdownMenuShortcut>{keysLabel(SHORTCUTS.settings.keys)}</DropdownMenuShortcut>
          </Link>
        </DropdownMenuItem>
        {admin && (
          <DropdownMenuItem asChild className="gap-2 text-[13px]">
            <Link
              to="/$workspace/settings/members"
              params={params}
              search={{ invite: true }}
              onClick={close}
            >
              <UserPlus aria-hidden="true" /> Invite and manage members
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuSub
          open={state === "switch"}
          onOpenChange={(o) => setShell({ workspaceMenu: o ? "switch" : "open" })}
        >
          <DropdownMenuSubTrigger className="gap-2 text-[13px]">
            <ArrowLeftRight className="size-4 text-muted-foreground" aria-hidden="true" />
            Switch workspace
            <DropdownMenuShortcut>{keysLabel(SHORTCUTS.switchWorkspace.keys)}</DropdownMenuShortcut>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-64">
            <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
              {me.user.email}
            </DropdownMenuLabel>
            {me.workspaces.map((w, i) => (
              <DropdownMenuItem key={w.id} asChild className="gap-2 text-[13px]">
                <Link to="/$workspace" params={{ workspace: w.urlKey }} onClick={close}>
                  <WorkspaceLogo workspace={w} />
                  <span className="truncate">{w.name}</span>
                  {w.id === workspace.id && (
                    <Check className="size-3.5 shrink-0" aria-label="Current workspace" />
                  )}
                  {i < 9 && <DropdownMenuShortcut>{i + 1}</DropdownMenuShortcut>}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Account
            </DropdownMenuLabel>
            <DropdownMenuItem asChild className="gap-2 text-[13px]">
              <Link to="/onboarding/workspace" search={{ another: true }} onClick={close}>
                <Plus aria-hidden="true" /> Create or join a workspace…
                {invites > 0 && (
                  <Badge className="ml-auto" aria-label={`${invites} pending invitations`}>
                    {invites}
                  </Badge>
                )}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="gap-2 text-[13px]" onSelect={() => void signOut()}>
          <LogOut aria-hidden="true" /> Log out
          <DropdownMenuShortcut>{keysLabel(SHORTCUTS.logOut.keys)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const TEAM_DRAG = "application/x-clyra-team";

/** The team's ··· menu in the sidebar: settings, order, and leaving the team. */
function TeamMenu({ team, workspace }: { team: SyncedTeam; workspace: CurrentWorkspace }) {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const joinLabel = joinTeamLabel(workspace);
  const me = useMe();
  const order = useOrderedTeams(workspace.id, me.user.id);
  const at = order.teams.findIndex((t) => t.id === team.id);
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Team options for ${team.name}`}
            className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/team:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuItem
            className="gap-2 text-[13px]"
            onSelect={() => void navigate({ to: "/$workspace/settings/teams/$teamKey", params })}
          >
            <Settings aria-hidden="true" /> Team settings
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2 text-[13px]"
            onSelect={() => void navigate({ to: "/$workspace/team/$teamKey/archive", params })}
          >
            <Archive aria-hidden="true" /> Open archives…
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2 text-[13px]"
            onSelect={() =>
              void navigate({
                to: "/$workspace/settings/join-team",
                params: { workspace: workspace.urlKey },
              })
            }
          >
            <UserPlus aria-hidden="true" /> {joinLabel}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="gap-2 text-[13px]"
            disabled={at <= 0}
            onSelect={() => order.move(team.id, order.teams[at - 1]?.id ?? null)}
          >
            <ArrowUp aria-hidden="true" /> Move up
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2 text-[13px]"
            disabled={at < 0 || at >= order.teams.length - 1}
            onSelect={() => order.move(team.id, order.teams[at + 2]?.id ?? null)}
          >
            <ArrowDown aria-hidden="true" /> Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2 text-[13px]" onSelect={() => setLeaving(true)}>
            <LogOut aria-hidden="true" /> Leave team…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <LeaveTeamDialog team={team} open={leaving} onOpenChange={setLeaving} />
    </>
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
      <div className="group/team relative">
        <CollapsibleTrigger
          className={cn(navItemClass, "w-full pr-8", current && !open && activeClass)}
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
        <TeamMenu team={team} workspace={workspace} />
      </div>
      <CollapsibleContent className="mt-px flex flex-col gap-px pl-4">
        <NavLink
          to="/$workspace/team/$teamKey/$view"
          params={{ ...params, view: "all" }}
          icon={<Layers className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Issues"
          count={all.length}
        />
        {/* Views of Issues hang off it on a guide line from the Issues icon, as in Linear; the
            rows start right of the line so their hover fill never covers it. */}
        <div className="relative flex flex-col gap-px">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-[15px] w-px bg-sidebar-border"
          />
          <NavLink
            to="/$workspace/team/$teamKey/$view"
            params={{ ...params, view: "active" }}
            icon={null}
            label="Active"
            count={active.length}
            className="ml-[22px]"
          />
          <NavLink
            to="/$workspace/team/$teamKey/$view"
            params={{ ...params, view: "backlog" }}
            icon={null}
            label="Backlog"
            count={backlog.length}
            className="ml-[22px]"
          />
        </div>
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
          to="/$workspace/team/$teamKey/views"
          params={params}
          icon={<Copy className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Views"
        />
        <NavLink
          to="/$workspace/settings/teams/$teamKey"
          params={params}
          icon={<Settings className="size-3.5 shrink-0" aria-hidden="true" />}
          label="Team settings"
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** A round icon button in the sidebar header (search, new issue), with its shortcut on hover. */
function HeaderButton({
  label,
  shortcut,
  children,
}: {
  label: string;
  shortcut: string;
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0 rounded-full bg-foreground/[0.06] text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-1.5">
        {label} <Kbd>{shortcut}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

/** Sidebar body; the shell renders it fixed on desktop and inside a sheet on mobile. */
export function Sidebar() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  // Like Linear, the sidebar lists the teams you're on; others are a join away.
  const { teams, move } = useOrderedTeams(workspace.id, me.user.id);
  const mine = useIssues({
    workspaceId: workspace.id,
    assigneeId: me.user.id,
    stateTypes: ["unstarted", "started"],
  });
  const unread = useUnreadNotificationCount(workspace.id);
  const invitations =
    useQuery({ ...meQuery, refetchInterval: 5 * 60_000 }).data?.pendingInvitations.length ?? 0;
  const joinLabel = joinTeamLabel(workspace);
  const ws = { workspace: workspace.urlKey };

  return (
    <div className="flex h-full flex-col gap-3 px-2 pt-2 pb-2">
      <div className="flex items-center gap-1.5">
        <WorkspaceMenu />
        <HeaderButton label="Search" shortcut="/">
          <Link to="/$workspace/search" params={ws} aria-label="Search">
            <Search className="size-4" aria-hidden="true" />
          </Link>
        </HeaderButton>
        <HeaderButton label="New issue" shortcut="C">
          <button type="button" aria-label="New issue" onClick={() => openCreateIssue()}>
            <SquarePen className="size-4" aria-hidden="true" />
          </button>
        </HeaderButton>
      </div>

      <nav
        aria-label="Main"
        className="scrollbar-subtle flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto"
      >
        <div className="flex flex-col gap-px">
          <NavLink
            to="/$workspace/inbox"
            params={ws}
            icon={<Inbox className="size-4 shrink-0" aria-hidden="true" />}
            label="Inbox"
            badge={unread + invitations}
          />
          <NavLink
            to="/$workspace/my-issues"
            params={ws}
            icon={<UserRound className="size-4 shrink-0" aria-hidden="true" />}
            label="My issues"
            count={mine.length}
          />
          <NavLink
            to="/$workspace/documents"
            params={ws}
            icon={<FileText className="size-4 shrink-0" aria-hidden="true" />}
            label="Documents"
          />
        </div>

        <Section title="Workspace">
          <NavLink
            to="/$workspace/projects"
            params={ws}
            icon={<Box className="size-4 shrink-0" aria-hidden="true" />}
            label="Projects"
          />
          {workspace.role !== "guest" && workspace.features.initiatives && (
            <NavLink
              to="/$workspace/initiatives"
              params={ws}
              icon={<Target className="size-4 shrink-0" aria-hidden="true" />}
              label="Initiatives"
            />
          )}
          <NavLink
            to="/$workspace/views"
            params={ws}
            icon={<Copy className="size-4 shrink-0" aria-hidden="true" />}
            label="Views"
          />
          <NavLink
            to="/$workspace/settings/members"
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

        <FavoritesNav />

        <Section
          title="Your teams"
          action={
            workspace.role !== "guest" && (
              <Button
                variant="ghost"
                size="icon-xs"
                asChild
                className="text-muted-foreground opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100"
              >
                <Link
                  to="/$workspace/settings/join-team"
                  params={ws}
                  aria-label={joinLabel}
                  title={joinLabel}
                >
                  <Plus aria-hidden="true" />
                </Link>
              </Button>
            )
          }
        >
          {/* Drag a team onto another to put it there; the team menu has Move up/down too. */}
          <ul aria-label="Your teams" className="flex flex-col gap-px">
            {/* Sub-teams (T25) sit under their parent when you're on both. */}
            {teams
              .filter((t) => !t.parentId || !teams.some((p) => p.id === t.parentId))
              .map((team) => (
                <li
                  key={team.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TEAM_DRAG, team.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes(TEAM_DRAG)) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    const id = e.dataTransfer.getData(TEAM_DRAG);
                    if (id && id !== team.id) move(id, team.id);
                  }}
                >
                  <TeamNav team={team} workspace={workspace} />
                  {teams.some((t) => t.parentId === team.id) && (
                    <ul
                      aria-label={`${team.name} sub-teams`}
                      className="ml-3 flex flex-col gap-px border-l pl-1"
                    >
                      {teams
                        .filter((t) => t.parentId === team.id)
                        .map((sub) => (
                          <li key={sub.id}>
                            <TeamNav team={sub} workspace={workspace} />
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              ))}
          </ul>
          {teams.length === 0 && workspace.role !== "guest" && (
            <NavLink
              to="/$workspace/settings/join-team"
              params={ws}
              icon={<Plus className="size-4 shrink-0" aria-hidden="true" />}
              label={joinLabel}
            />
          )}
        </Section>

        <ExploringNav />
      </nav>
    </div>
  );
}
