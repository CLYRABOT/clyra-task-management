import { Store, useSelector } from "@tanstack/react-store";

/** Which sidebar the shell shows: the app's, or settings mode's. Set by route static data. */
export type ShellMode = "app" | "settings";

/** App-shell chrome state, shared by the sidebar (workspace feature) and page headers. */
type ShellState = {
  /** Desktop: sidebar hidden to give the main panel the full width. */
  sidebarCollapsed: boolean;
  /** Mobile: the sidebar sheet is open. */
  mobileNavOpen: boolean;
  mode: ShellMode;
  /** The last page outside settings, where "Back to app" returns. */
  lastAppHref: string | null;
  /** The workspace menu, and whether its Switch workspace submenu is expanded (O then W). */
  workspaceMenu: "closed" | "open" | "switch";
};

export const shellStore = new Store<ShellState>({
  sidebarCollapsed: false,
  mobileNavOpen: false,
  mode: "app",
  lastAppHref: null,
  workspaceMenu: "closed",
});

export function setShell(patch: Partial<ShellState>) {
  shellStore.setState((s) => ({ ...s, ...patch }));
}

export function useShell<T>(select: (s: ShellState) => T): T {
  return useSelector(shellStore, select);
}
