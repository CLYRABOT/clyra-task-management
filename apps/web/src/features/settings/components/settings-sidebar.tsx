import { Input } from "@clyra/ui/components/input";
import { Kbd } from "@clyra/ui/components/kbd";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, Plus, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { joinTeamLabel, TeamIcon, useMyTeams } from "#/features/issues/index.ts";
import { setShell, useShell } from "#/shared/lib/shell-store.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { matchesSearch, SETTINGS_NAV } from "../nav.ts";

const itemClass =
  "flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50";
const activeClass = "bg-sidebar-accent font-medium text-sidebar-foreground";

/** Where "Back to app" goes: the last page outside settings in this workspace, else its home. */
export function useBackToApp() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const last = useShell((s) => s.lastAppHref);
  return () => {
    setShell({ mobileNavOpen: false });
    const href = last?.startsWith(`/${workspace.urlKey}`) ? last : `/${workspace.urlKey}`;
    void navigate({ href });
  };
}

type Entry =
  | { kind: "page"; key: string; to: (typeof SETTINGS_NAV)[number]["items"][number]["to"] }
  | { kind: "team"; key: string; teamKey: string };

/**
 * Settings mode's sidebar, in place of the app sidebar: "Back to app" and a search box stay pinned
 * above a scrolling list of grouped pages. Typing filters the list; ↑/↓ and Enter open a match.
 */
export function SettingsSidebar() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  const teams = useMyTeams(workspace.id, me.user.id);
  const joinLabel = joinTeamLabel(workspace);
  const navigate = useNavigate();
  const back = useBackToApp();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const params = { workspace: workspace.urlKey };

  useShortcut(
    { id: "settings-search", keys: "/", label: "Search settings", group: "Settings" },
    () => searchRef.current?.focus(),
  );

  const groups = useMemo(() => {
    const pages = SETTINGS_NAV.map((g) => ({
      title: g.title,
      items: g.items.filter(
        (i) => (i.visible?.(workspace.role) ?? true) && matchesSearch(i, query),
      ),
    }));
    const teamItems = teams.filter((t) =>
      matchesSearch({ label: t.name, keywords: [t.key, "team settings", "workflow"] }, query),
    );
    return { pages: pages.filter((g) => g.items.length), teamItems };
  }, [workspace.role, query, teams]);

  // Flat order of what's shown, for arrow-key navigation while searching.
  const flat: Entry[] = [
    ...groups.pages.flatMap((g) =>
      g.items.map((i) => ({ kind: "page" as const, key: i.to, to: i.to })),
    ),
    ...groups.teamItems.map((t) => ({ kind: "team" as const, key: t.id, teamKey: t.key })),
  ];
  const highlighted = query ? flat[Math.min(active, flat.length - 1)]?.key : undefined;

  const open = (entry: Entry | undefined) => {
    if (!entry) return;
    setShell({ mobileNavOpen: false });
    setQuery("");
    if (entry.kind === "page") void navigate({ to: entry.to, params });
    else
      void navigate({
        to: "/$workspace/settings/teams/$teamKey",
        params: { ...params, teamKey: entry.teamKey },
      });
  };

  const close = () => setShell({ mobileNavOpen: false });

  return (
    <div className="flex h-full flex-col gap-3 px-2 pt-2 pb-2">
      <button
        type="button"
        onClick={back}
        className="flex h-8 items-center gap-1.5 self-start rounded-md px-1.5 text-[13px] font-medium text-sidebar-foreground/80 outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to app
      </button>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          ref={searchRef}
          type="search"
          aria-label="Search settings"
          placeholder="Search…"
          value={query}
          className="h-8 bg-background pl-7 text-[13px]"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, flat.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && query) {
              e.preventDefault();
              open(flat[Math.min(active, flat.length - 1)]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              if (query) setQuery("");
              else e.currentTarget.blur();
            }
          }}
        />
        {!query && (
          <Kbd className="pointer-events-none absolute top-1/2 right-2 h-[18px] -translate-y-1/2 border bg-subtle px-1 text-[10px]">
            /
          </Kbd>
        )}
      </div>

      <nav aria-label="Settings" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        {groups.pages.map((g) => (
          <div key={g.title ?? "top"} className="flex flex-col gap-px">
            {g.title && (
              <h2 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{g.title}</h2>
            )}
            {g.items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                params={params}
                onClick={close}
                activeOptions={{ exact: true }}
                className={cn(itemClass, highlighted === item.to && "bg-sidebar-accent")}
                activeProps={{ className: activeClass, "aria-current": "page" }}
              >
                <item.icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            ))}
          </div>
        ))}
        {(groups.teamItems.length > 0 || (!query && workspace.role !== "guest")) && (
          <div className="flex flex-col gap-px">
            <h2 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">Your teams</h2>
            {groups.teamItems.map((team) => (
              <Link
                key={team.id}
                to="/$workspace/settings/teams/$teamKey"
                params={{ ...params, teamKey: team.key }}
                onClick={close}
                className={cn(itemClass, highlighted === team.id && "bg-sidebar-accent")}
                activeProps={{ className: activeClass, "aria-current": "page" }}
              >
                <TeamIcon team={team} />
                <span className="truncate">{team.name}</span>
              </Link>
            ))}
            {!query && workspace.role !== "guest" && (
              <Link
                to="/$workspace/settings/join-team"
                params={params}
                onClick={close}
                className={cn(itemClass, "text-muted-foreground")}
                activeProps={{ className: activeClass, "aria-current": "page" }}
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{joinLabel}</span>
              </Link>
            )}
          </div>
        )}
        {query && flat.length === 0 && (
          <p className="px-2 text-[13px] text-muted-foreground">No settings match “{query}”.</p>
        )}
      </nav>
    </div>
  );
}
