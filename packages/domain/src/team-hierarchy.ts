/**
 * Sub-teams (Batch 3 T20). Teams form a forest through `parentId`. How deep it may go is a
 * capability: Community allows one level (parent → sub-team); `ee/` raises it. The rules are pure
 * so the server and the web app give the same answer.
 */
import { z } from "zod";

/** Levels below a top-level team that Community allows. */
export const COMMUNITY_MAX_TEAM_DEPTH = 1;
/** The most any edition allows; the code handles any depth up to it. */
export const MAX_TEAM_DEPTH = 5;

export const setTeamParentSchema = z.object({ parentId: z.uuid().nullable() });
export type SetTeamParentInput = z.infer<typeof setTeamParentSchema>;

export interface TeamNode {
  id: string;
  parentId: string | null;
}

export interface InheritingTeam extends TeamNode {
  inheritStates: boolean;
  cyclesEnabled: boolean;
}

/**
 * Where a team's workflow states come from (T22): the nearest ancestor that doesn't inherit,
 * following `inheritStates` up the tree.
 */
export function statesTeamId(teams: readonly InheritingTeam[], teamId: string): string {
  const byId = new Map(teams.map((t) => [t.id, t]));
  let at = byId.get(teamId);
  const seen = new Set<string>();
  while (at?.inheritStates && at.parentId && !seen.has(at.id)) {
    seen.add(at.id);
    const up = byId.get(at.parentId);
    if (!up) break;
    at = up;
  }
  return at?.id ?? teamId;
}

/**
 * Whose cycles a team's issues use (T22): the topmost ancestor running cycles, since sub-teams
 * follow their parent's schedule; the team itself otherwise.
 */
export function cyclesTeamId(teams: readonly InheritingTeam[], teamId: string): string {
  let id = teamId;
  for (const up of teamAncestors(teams, teamId))
    if (teams.find((t) => t.id === up)?.cyclesEnabled) id = up;
  return id;
}

/** Ancestors of a team, nearest first. Stops at a loop instead of spinning. */
export function teamAncestors(teams: readonly TeamNode[], teamId: string): string[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const out: string[] = [];
  let at = byId.get(teamId)?.parentId ?? null;
  while (at && !out.includes(at) && at !== teamId) {
    out.push(at);
    at = byId.get(at)?.parentId ?? null;
  }
  return out;
}

/** Every team below this one, at any depth. */
export function teamDescendants(teams: readonly TeamNode[], teamId: string): string[] {
  const out: string[] = [];
  const queue = [teamId];
  while (queue.length) {
    const id = queue.shift();
    for (const t of teams)
      if (t.parentId === id && t.id !== teamId && !out.includes(t.id)) {
        out.push(t.id);
        queue.push(t.id);
      }
  }
  return out;
}

/** How many levels hang below a team (0 for a team without sub-teams). */
function subtreeHeight(
  teams: readonly TeamNode[],
  teamId: string,
  seen = new Set<string>(),
): number {
  seen.add(teamId);
  let h = 0;
  for (const t of teams)
    if (t.parentId === teamId && !seen.has(t.id))
      h = Math.max(h, 1 + subtreeHeight(teams, t.id, seen));
  return h;
}

/**
 * Why `teamId` can't sit under `parentId`, or null when it can. `teamId` may be a team that
 * doesn't exist yet (creating a sub-team).
 */
export function teamParentProblem(
  teams: readonly TeamNode[],
  teamId: string,
  parentId: string | null,
  maxDepth: number,
): string | null {
  if (!parentId) return null;
  if (parentId === teamId) return "A team can't be its own parent";
  if (!teams.some((t) => t.id === parentId)) return "Parent team not found";
  const above = teamAncestors(teams, parentId);
  if (above.includes(teamId) || teamDescendants(teams, teamId).includes(parentId))
    return "A team can't sit under one of its own sub-teams";
  const depth = above.length + 1 + subtreeHeight(teams, teamId);
  if (depth > maxDepth)
    return maxDepth === 1
      ? "Sub-teams can't have sub-teams of their own"
      : `Teams nest at most ${maxDepth} levels deep`;
  return null;
}

/** Converting a team into a sub-team (T23): what to do with each conflict the plan lists. */
export const convertToSubTeamSchema = z.object({
  parentId: z.uuid(),
  inheritStates: z.boolean(),
  /** Own state id → parent state id, when inheriting. Unlisted states map by kind. */
  stateMap: z.record(z.uuid(), z.uuid()).default({}),
  /** Team label id → merge into the parent's label of that name, or rename to keep both. */
  labels: z.record(z.uuid(), z.enum(["merge", "rename"])).default({}),
  /** Put team members who aren't on the parent onto it. */
  addMembers: z.boolean().default(false),
});
export type ConvertToSubTeamInput = z.input<typeof convertToSubTeamSchema>;

export interface SubTeamPlan {
  parent: { id: string; name: string; private: boolean; cyclesEnabled: boolean };
  /** Problems no choice in the wizard fixes; converting is refused while there are any. */
  blockers: string[];
  missingMembers: { principalId: string; name: string }[];
  states: { id: string; name: string; type: string; issueCount: number; suggestedId: string }[];
  parentStates: { id: string; name: string; type: string }[];
  labels: { id: string; name: string; parentLabelId: string; issueCount: number }[];
  cycles: {
    /** The team's open cycles that close or go away. */
    open: { id: string; number: number; name: string | null; issueCount: number }[];
    /** The parent cycle their unfinished issues join, if any. */
    target: { id: string; number: number; name: string | null } | null;
  } | null;
}
