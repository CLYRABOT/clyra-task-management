/**
 * The policy engine (design §7.2): one `can()` for every surface. Sync groups are derived from
 * the same data, so the sync stream and the API can never disagree about visibility.
 */
import { schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { activeRole, type Role, type Who } from "./access.ts";
import type { CommandContext, Tx } from "./context.ts";
import { CommandError } from "./errors.ts";
import { groups } from "./sync.ts";

type Db = Tx | CommandContext["db"];

export type Actor = {
  principalId: string;
  workspaceId: string;
  role: Role;
  /** Teams whose data this actor can see and edit. */
  teamIds: ReadonlySet<string>;
  /** Teams the actor explicitly belongs to (team_member rows). */
  memberOfTeamIds: ReadonlySet<string>;
  /** Every team in this workspace, visible or not. Ids from other workspaces are never in it. */
  workspaceTeamIds: ReadonlySet<string>;
};

export type Action =
  | "workspace.manage"
  | "team.create"
  | "team.manage"
  | "workflow.manage"
  | "label.manage"
  | "issue.read"
  | "issue.write"
  | "project.create"
  | "project.read"
  | "project.write"
  | "initiative.read"
  | "initiative.write";

/** Loads role and team access. Non-members get `not_found` so a workspace's existence stays private. */
export async function loadActor(db: Db, workspaceId: string, who: Who): Promise<Actor> {
  const principalId = typeof who === "string" ? who : who.principalId;
  // Suspended members are treated exactly like outsiders everywhere access is checked.
  const m = { role: await activeRole(db, workspaceId, who) };
  const teams = await db
    .select({ id: schema.team.id, private: schema.team.private })
    .from(schema.team)
    .where(eq(schema.team.workspaceId, workspaceId));
  const mine = await db
    .select({ teamId: schema.teamMember.teamId })
    .from(schema.teamMember)
    .where(
      and(
        eq(schema.teamMember.workspaceId, workspaceId),
        eq(schema.teamMember.principalId, principalId),
      ),
    );
  const memberOf = new Set(mine.map((t) => t.teamId));
  // An API key limited to some teams sees only those, and only while its owner still can.
  const keyTeams = typeof who === "string" ? null : (who.apiKey?.teamIds ?? null);
  // Members see every public team; private teams and guests need an explicit team membership.
  const visible = teams
    .filter((t) => memberOf.has(t.id) || (!t.private && m.role !== "guest"))
    .filter((t) => !keyTeams || keyTeams.includes(t.id))
    .map((t) => t.id);
  return {
    principalId,
    workspaceId,
    role: m.role,
    teamIds: new Set(visible),
    memberOfTeamIds: memberOf,
    workspaceTeamIds: new Set(teams.map((t) => t.id)),
  };
}

const isAdmin = (a: Actor) => a.role === "owner" || a.role === "admin";

/** What an action is checked against: a team, or (projects) the teams a project belongs to. */
export type Resource = { teamId?: string | null; teamIds?: readonly string[] };

export function can(actor: Actor, action: Action, resource: Resource = {}) {
  const teamId = resource.teamId ?? null;
  const sees = teamId !== null && actor.teamIds.has(teamId);
  switch (action) {
    case "workspace.manage":
      return isAdmin(actor);
    case "team.create":
      return actor.role !== "guest";
    case "team.manage":
    case "workflow.manage":
      // Admins may manage any team of *this* workspace (private ones too); a team id from
      // another workspace must never pass, or a command would write into that workspace.
      if (teamId === null || !actor.workspaceTeamIds.has(teamId)) return false;
      // Team members manage their own team; guests never do (they could widen their own access).
      return (
        isAdmin(actor) || (sees && actor.memberOfTeamIds.has(teamId) && actor.role !== "guest")
      );
    case "label.manage":
      // Workspace labels: admins. Team labels: anyone but guests who can see the team.
      return teamId === null ? isAdmin(actor) : sees && actor.role !== "guest";
    case "issue.read":
    case "issue.write":
      return sees;
    // Projects span teams: visible through any of them; guests only read. Creating one needs
    // every team it's shared with to be visible, so nobody puts work into a team they can't see.
    case "project.read":
      return (resource.teamIds ?? []).some((t) => actor.teamIds.has(t));
    case "project.write":
      return actor.role !== "guest" && (resource.teamIds ?? []).some((t) => actor.teamIds.has(t));
    // Initiatives are workspace-wide: every member but guests sees and edits them.
    case "initiative.read":
    case "initiative.write":
      return actor.role !== "guest";
    case "project.create": {
      const ids = resource.teamIds ?? [];
      return actor.role !== "guest" && ids.length > 0 && ids.every((t) => actor.teamIds.has(t));
    }
  }
}

/** Throws `not_found` when the team is invisible to the actor (don't leak it), else `forbidden`. */
export function authorize(actor: Actor, action: Action, resource: Resource = {}) {
  if (can(actor, action, resource)) return;
  if (resource.teamId && !actor.teamIds.has(resource.teamId))
    throw new CommandError("not_found", "Team not found");
  throw new CommandError("forbidden", "You don't have permission to do this");
}

/** The sync groups a connection for this actor subscribes to (design §5.2). */
export function syncGroupsFor(actor: Actor): string[] {
  return [
    groups.workspace(actor.workspaceId),
    ...(actor.role === "guest" ? [] : [groups.members(actor.workspaceId)]),
    groups.user(actor.principalId),
    ...[...actor.teamIds].map(groups.team),
  ];
}

/** Public teams are listed workspace-wide; a private team's row is visible only to its members. */
export function teamRowGroups(team: { id: string; workspaceId: string; private: boolean }) {
  return team.private ? [groups.team(team.id)] : [groups.workspace(team.workspaceId)];
}
