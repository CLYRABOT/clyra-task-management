/**
 * Teams you opened but aren't on (T13), listed under "Exploring" in the sidebar. Local to this
 * tab and gone on reload, on purpose: browsing a team shouldn't change anything lasting.
 */
import { Store, useSelector } from "@tanstack/react-store";

const exploringStore = new Store<readonly string[]>([]);

export function exploreTeam(teamId: string) {
  if (!exploringStore.state.includes(teamId)) exploringStore.setState((ids) => [...ids, teamId]);
}

export function stopExploring(teamId: string) {
  exploringStore.setState((ids) => ids.filter((id) => id !== teamId));
}

export function useExploringTeamIds(): readonly string[] {
  return useSelector(exploringStore, (s) => s);
}
