import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@clyra/ui/components/sheet";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { cn } from "@clyra/ui/lib/utils";
import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { FavoriteStar, FavoritesPicker } from "#/features/favorites/index.ts";
import { InboxShortcuts } from "#/features/inbox/index.ts";
import { CreateIssueDialog } from "#/features/issues/index.ts";
import { CreateProjectDialog } from "#/features/projects/index.ts";
import { RecentIssuesButton, RecentIssuesPicker, SearchShortcut } from "#/features/search/index.ts";
import { SettingsSidebar, useBackToApp } from "#/features/settings/index.ts";
import { FavoriteSlotProvider } from "#/shared/lib/favorite-slot.tsx";
import { HeaderSlotProvider } from "#/shared/lib/header-slot.tsx";
import { setShell, useShell } from "#/shared/lib/shell-store.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useReportTimeZone } from "../time-zone.ts";
import { LiveBar } from "./live-bar.tsx";
import { Sidebar, WorkspaceShortcuts } from "./sidebar.tsx";
import { TeamShortcuts } from "./team-shortcuts.tsx";

/**
 * Settings mode: a route with `staticData.shell = "settings"` swaps the sidebar. The last page
 * outside it is remembered for "Back to app", and Esc goes back there.
 */
function useShellMode() {
  const settings = useRouterState({
    select: (s) => s.matches.some((m) => m.staticData?.shell === "settings"),
  });
  const location = useRouterState({ select: (s) => s.location });
  useEffect(() => {
    // The location changes before the new route matches, so check the path too: a settings URL
    // must never become the place "Back to app" returns to.
    const inSettings = settings || location.pathname.split("/")[2] === "settings";
    setShell(inSettings ? { mode: "settings" } : { mode: "app", lastAppHref: location.href });
  }, [settings, location]);
  return settings;
}

function SettingsEscape() {
  const back = useBackToApp();
  useShortcut(
    { id: "settings-back", keys: "escape", label: "Back to app", group: "Settings" },
    back,
  );
  return null;
}

/**
 * Signed-in app frame: sidebar on the left (a sheet below md), and the page in a white rounded
 * panel inset from it.
 */
export function AppShell({ children }: { children: ReactNode }) {
  useReportTimeZone();
  const collapsed = useShell((s) => s.sidebarCollapsed);
  const mobileOpen = useShell((s) => s.mobileNavOpen);
  const settings = useShellMode();
  const nav = settings ? <SettingsSidebar /> : null;
  return (
    <div className="flex h-dvh overflow-hidden bg-sidebar text-sidebar-foreground">
      <aside
        aria-label="Sidebar"
        className={cn("hidden w-60 shrink-0 md:block", collapsed && !settings && "md:hidden")}
      >
        {nav ?? <Sidebar onCollapse={() => setShell({ sidebarCollapsed: true })} />}
      </aside>
      <Sheet open={mobileOpen} onOpenChange={(o) => setShell({ mobileNavOpen: o })}>
        <SheetContent side="left" showCloseButton={false} className="w-72 bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            {settings ? "Settings navigation" : "Workspace navigation"}
          </SheetDescription>
          {nav ?? <Sidebar />}
        </SheetContent>
      </Sheet>
      <main
        className={cn(
          "flex min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground md:my-2 md:mr-2 md:rounded-xl md:border md:shadow-xs",
          // Classic: flush against the sidebar, no floating panel. Phones are always like this.
          "classic:md:m-0 classic:md:rounded-none classic:md:border-y-0 classic:md:border-r-0 classic:md:shadow-none",
          collapsed && !settings && "md:ml-2 classic:md:ml-0 classic:md:border-l-0",
        )}
      >
        <FavoriteSlotProvider value={FavoriteStar}>
          <HeaderSlotProvider
            value={
              <>
                <RecentIssuesButton />
                <LiveBar />
              </>
            }
          >
            {children}
          </HeaderSlotProvider>
        </FavoriteSlotProvider>
      </main>
      <CreateIssueDialog />
      <CreateProjectDialog />
      <FavoritesPicker />
      <TeamShortcuts />
      <InboxShortcuts />
      <RecentIssuesPicker />
      <SearchShortcut />
      <WorkspaceShortcuts />
      {settings && <SettingsEscape />}
    </div>
  );
}

/** Placeholder while the workspace loads (layout route pending state). */
export function ShellSkeleton() {
  return (
    <div className="flex h-dvh overflow-hidden bg-sidebar">
      <div className="hidden w-60 shrink-0 flex-col gap-4 p-3 md:flex">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-8 w-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-24" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-5 w-32" />
          <Skeleton className="ml-4 h-5 w-24" />
          <Skeleton className="ml-4 h-5 w-20" />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-background md:my-2 md:mr-2 md:rounded-xl md:border">
        <div className="flex h-12 items-center border-b px-4">
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex h-11 items-center gap-2 border-b px-4">
          <Skeleton className="h-6 w-20" />
          <Skeleton className="h-6 w-16" />
          <Skeleton className="h-6 w-16" />
        </div>
        <div className="flex flex-1 gap-3 p-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex w-[280px] shrink-0 flex-col gap-2 rounded-xl bg-subtle p-2"
            >
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-20 w-full bg-background" />
              <Skeleton className="h-20 w-full bg-background" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
