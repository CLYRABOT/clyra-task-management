/**
 * The policy engine (design §7.2): one `can()` for every surface. Sync groups are derived from
 * the same data, so the sync stream and the API can never disagree about visibility.
 */
import { schema } from "@clyra/db";
import type { TeamPermission } from "@clyra/domain";
import { and, eq, isNull } from "drizzle-orm";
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
  /** Teams the actor owns (team_member.role = owner). */
  ownerOfTeamIds: ReadonlySet<string>;
  /** Per-team permission settings (T2), for every team of the workspace. */
  teamRules: ReadonlyMap<string, TeamRules>;
  /** Every team in this workspace, visible or not. Ids from other workspaces are never in it. */
  workspaceTeamIds: ReadonlySet<string>;
  /** Retired teams (T11): readable, but nothing in them may change. */
  retiredTeamIds?: ReadonlySet<string>;
};

export type TeamRules = { memberManage: TeamPermission; settingsManage: TeamPermission };

export type Action =
  | "workspace.manage"
  | "team.manage"
  | "team.members"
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
/** A private sub-team open to its parent's members (T21). */
export function restrictedFor(
  t: { private: boolean; parentId: string | null; subAccess: string },
  memberOf: ReadonlySet<string>,
) {
  return t.private && t.subAccess === "restricted" && !!t.parentId && memberOf.has(t.parentId);
}

export async function loadActor(db: Db, workspaceId: string, who: Who): Promise<Actor> {
  const principalId = typeof who === "string" ? who : who.principalId;
  // Suspended members are treated exactly like outsiders everywhere access is checked.
  const m = { role: await activeRole(db, workspaceId, who) };
  const teams = await db
    .select({
      id: schema.team.id,
      private: schema.team.private,
      parentId: schema.team.parentId,
      subAccess: schema.team.subAccess,
      retiredAt: schema.team.retiredAt,
      memberManage: schema.team.memberManage,
      settingsManage: schema.team.settingsManage,
    })
    .from(schema.team)
    // A deleted team (T10) is gone for everyone until it's restored.
    .where(and(eq(schema.team.workspaceId, workspaceId), isNull(schema.team.deletedAt)));
  const mine = await db
    .select({ teamId: schema.teamMember.teamId, role: schema.teamMember.role })
    .from(schema.teamMember)
    .where(
      and(
        eq(schema.teamMember.workspaceId, workspaceId),
        eq(schema.teamMember.principalId, principalId),
      ),
    );
  const memberOf = new Set(mine.map((t) => t.teamId));
  const ownerOf = new Set(mine.filter((t) => t.role === "owner").map((t) => t.teamId));
  // An API key limited to some teams sees only those, and only while its owner still can.
  const keyTeams = typeof who === "string" ? null : (who.apiKey?.teamIds ?? null);
  // Members see every public team; private teams and guests need an explicit team membership,
  // except a restricted sub-team (T21), which its parent's members see too.
  const visible = teams
    .filter(
      (t) =>
        memberOf.has(t.id) || (m.role !== "guest" && (!t.private || restrictedFor(t, memberOf))),
    )
    .filter((t) => !keyTeams || keyTeams.includes(t.id))
    .map((t) => t.id);
  return {
    principalId,
    workspaceId,
    role: m.role,
    teamIds: new Set(visible),
    memberOfTeamIds: memberOf,
    ownerOfTeamIds: ownerOf,
    teamRules: new Map(
      teams.map((t) => [t.id, { memberManage: t.memberManage, settingsManage: t.settingsManage }]),
    ),
    workspaceTeamIds: new Set(teams.map((t) => t.id)),
    retiredTeamIds: new Set(teams.filter((t) => t.retiredAt).map((t) => t.id)),
  };
}

/**
 * Actions that change a team or its work. Membership (team.members) isn't one: people may still
 * leave a retired team, and admins tidy its roster.
 */
const WRITES: ReadonlySet<Action> = new Set([
  "team.manage",
  "workflow.manage",
  "label.manage",
  "issue.write",
  "project.write",
  "project.create",
]);

/** Whether a write is refused because its team is retired (projects: all their teams). */
function retiredWrite(actor: Actor, action: Action, resource: Resource): boolean {
  const retired = actor.retiredTeamIds;
  if (!retired?.size || !WRITES.has(action)) return false;
  if (resource.teamId) return retired.has(resource.teamId);
  const ids = resource.teamIds ?? [];
  if (ids.length === 0) return false;
  // A new project can't go into a retired team; an existing one is frozen once all its teams are.
  return action === "project.create"
    ? ids.some((t) => retired.has(t))
    : ids.every((t) => retired.has(t));
}

/** For writes checked without authorize (comments, reactions): a retired team is read-only. */
export function refuseRetired(actor: Actor, teamId: string) {
  if (actor.retiredTeamIds?.has(teamId)) throw new CommandError("conflict", "Team is retired");
}

/** An archived issue (T16) is read-only: it changes only by being restored. */
export function refuseArchived(issue: { archivedAt: Date | null }) {
  if (issue.archivedAt) throw new CommandError("conflict", "Issue is archived");
}

/** Options for a check: `allowRetired` for the few commands that act on a retired team itself. */
export type CheckOptions = { allowRetired?: boolean };

const isAdmin = (a: Actor) => a.role === "owner" || a.role === "admin";

/** What an action is checked against: a team, or (projects) the teams a project belongs to. */
export type Resource = { teamId?: string | null; teamIds?: readonly string[] };

export function can(
  actor: Actor,
  action: Action,
  resource: Resource = {},
  opts: CheckOptions = {},
): boolean {
  if (!opts.allowRetired && retiredWrite(actor, action, resource)) return false;
  const teamId = resource.teamId ?? null;
  const sees = teamId !== null && actor.teamIds.has(teamId);
  switch (action) {
    case "workspace.manage":
      return isAdmin(actor);
    case "team.manage":
    case "team.members":
    case "workflow.manage": {
      // Admins may manage any team of *this* workspace (private ones too); a team id from
      // another workspace must never pass, or a command would write into that workspace.
      if (teamId === null || !actor.workspaceTeamIds.has(teamId)) return false;
      if (isAdmin(actor)) return true;
      // Guests never manage a team: they could widen their own access.
      if (!sees || actor.role === "guest") return false;
      if (actor.ownerOfTeamIds.has(teamId)) return true;
      if (action === "team.manage" || !actor.memberOfTeamIds.has(teamId)) return false;
      // Plain members get what the team's settings (T2) hand to members.
      const rules = actor.teamRules.get(teamId);
      const setting = action === "team.members" ? rules?.memberManage : rules?.settingsManage;
      return setting === "members";
    }
    case "label.manage":
      // Workspace labels: admins. Team labels follow the team's settings permission.
      return teamId === null ? isAdmin(actor) : can(actor, "workflow.manage", resource);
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
export function authorize(
  actor: Actor,
  action: Action,
  resource: Resource = {},
  opts: CheckOptions = {},
) {
  if (can(actor, action, resource, opts)) return;
  if (
    !opts.allowRetired &&
    retiredWrite(actor, action, resource) &&
    can(actor, action, resource, { allowRetired: true })
  )
    throw new CommandError("conflict", "Team is retired");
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

/**
 * A team row goes to the team's own group. Everyone who may see the team holds it: members of
 * the workspace for public teams (loadActor lists them), guests and private-team members only
 * through team_member. `ws:` would also reach guests, whom bootstrap never shows public teams.
 */
export function teamRowGroups(team: { id: string }) {
  return [groups.team(team.id)];
}
