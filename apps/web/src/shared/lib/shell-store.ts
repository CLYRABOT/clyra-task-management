import { Store, useSelector } from "@tanstack/react-store";

/** App-shell chrome state, shared by the sidebar (workspace feature) and page headers. */
type ShellState = {
  /** Desktop: sidebar hidden to give the main panel the full width. */
  sidebarCollapsed: boolean;
  /** Mobile: the sidebar sheet is open. */
  mobileNavOpen: boolean;
};

export const shellStore = new Store<ShellState>({ sidebarCollapsed: false, mobileNavOpen: false });

export function setShell(patch: Partial<ShellState>) {
  shellStore.setState((s) => ({ ...s, ...patch }));
}

export function useShell<T>(select: (s: ShellState) => T): T {
  return useSelector(shellStore, select);
}
