/**
 * Edition capabilities. Core ships the Community values; a commercial build raises them at startup
 * through `setCapabilities` (core never imports `ee/`, so the call comes from the other side).
 */
import { COMMUNITY_MAX_TEAM_DEPTH, MAX_TEAM_DEPTH } from "@clyra/domain";

export interface Capabilities {
  /** Levels of sub-teams below a top-level team (T20). */
  maxTeamDepth: number;
}

let current: Capabilities = { maxTeamDepth: COMMUNITY_MAX_TEAM_DEPTH };

export function capabilities(): Readonly<Capabilities> {
  return current;
}

export function setCapabilities(next: Partial<Capabilities>) {
  const maxTeamDepth = Math.min(
    Math.max(next.maxTeamDepth ?? current.maxTeamDepth, 0),
    MAX_TEAM_DEPTH,
  );
  current = { ...current, ...next, maxTeamDepth };
}
