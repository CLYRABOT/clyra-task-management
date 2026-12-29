import { Store, useSelector } from "@tanstack/react-store";

/** Which sidebar the shell shows: the app's, or settings mode's. Set by route static data. */
export type ShellMode = "app" | "settings";

/** App-shell chrome state, shared by the sidebar (workspace feature) and page headers. */
type ShellState = {
  /** Desktop: sidebar hidden to give the main panel the full width (it still peeks on hover). */
  sidebarCollapsed: boolean;
  /** Desktop sidebar width in px, set by dragging its edge. */
  sidebarWidth: number;
  /** Mobile: the sidebar sheet is open. */
  mobileNavOpen: boolean;
  mode: ShellMode;
  /** The last page outside settings, where "Back to app" returns. */
  lastAppHref: string | null;
  /** The workspace menu, and whether its Switch workspace submenu is expanded (O then W). */
  workspaceMenu: "closed" | "open" | "switch";
};

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 380;
export const SIDEBAR_DEFAULT_WIDTH = 240;
const STORAGE_KEY = "clyra.sidebar";

export const clampSidebarWidth = (w: number) =>
  Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, w)));

/** The layout the person left the sidebar in, so a reload doesn't undo it. */
function stored(): { collapsed: boolean; width: number } {
  const fallback = { collapsed: false, width: SIDEBAR_DEFAULT_WIDTH };
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      collapsed?: unknown;
      width?: unknown;
    } | null;
    return {
      collapsed: raw?.collapsed === true,
      width: typeof raw?.width === "number" ? clampSidebarWidth(raw.width) : fallback.width,
    };
  } catch {
    return fallback;
  }
}

const initial = stored();

export const shellStore = new Store<ShellState>({
  sidebarCollapsed: initial.collapsed,
  sidebarWidth: initial.width,
  mobileNavOpen: false,
  mode: "app",
  lastAppHref: null,
  workspaceMenu: "closed",
});

export function setShell(patch: Partial<ShellState>) {
  shellStore.setState((s) => ({ ...s, ...patch }));
  if (
    (patch.sidebarCollapsed !== undefined || patch.sidebarWidth !== undefined) &&
    typeof localStorage !== "undefined"
  ) {
    const s = shellStore.state;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ collapsed: s.sidebarCollapsed, width: s.sidebarWidth }),
      );
    } catch {
      // Private mode or a full quota: the layout just won't survive a reload.
    }
  }
}

export function useShell<T>(select: (s: ShellState) => T): T {
  return useSelector(shellStore, select);
}
