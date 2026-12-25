import type { SyncedTeam, SyncedTeamMember, SyncedUser } from "@clyra/domain";

/**
 * People who can be assigned or mentioned on a team's issues: those who can see the team.
 * Private teams: only their members. Public teams: everyone but guests, plus guests on the team.
 * Mirrors the server's assignee check (T9).
 */
export function assignableUsers(
  users: readonly SyncedUser[],
  team: Pick<SyncedTeam, "id" | "private"> | undefined,
  members: readonly SyncedTeamMember[],
): SyncedUser[] {
  if (!team) return [...users];
  const onTeam = new Set(members.filter((m) => m.teamId === team.id).map((m) => m.principalId));
  return users.filter((u) => onTeam.has(u.id) || (!team.private && u.role !== "guest"));
}
