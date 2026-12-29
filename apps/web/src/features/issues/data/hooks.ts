/**
 * Read hooks over the local store. Every issue screen reads data only through these, so the
 * sync engine can replace the store without touching components.
 */
import type {
  SearchableIssue,
  SyncedComment,
  SyncedIssue,
  SyncedLabel,
  SyncedTeam,
  SyncedTeamMember,
  SyncedTeamResource,
  SyncedUser,
  SyncedWorkflowState,
  WorkflowStateType,
} from "@clyra/domain";
import { statesTeamId, teamAncestors, teamDescendants, teamForKey } from "@clyra/domain";
import { useRow, useRows, useRowsBy } from "@clyra/sync-react";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { usePreferences } from "#/shared/lib/theme.ts";
import { assignableUsers } from "../lib/assignable.ts";
import { issuesStore } from "./store.ts";
import { useSource } from "./sync.ts";

const sameCounts = (a: Map<string, number>, b: Map<string, number>) =>
  a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

export type IssuesQuery = {
  workspaceId: string;
  teamId?: string;
  /** More teams to include besides `teamId` (a parent's sub-teams, T22). */
  alsoTeamIds?: string[];
  assigneeId?: string;
  creatorId?: string;
  stateTypes?: WorkflowStateType[];
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export function useTeams(workspaceId: string): SyncedTeam[] {
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(
    () => teams.filter((t) => t.workspaceId === workspaceId).sort(byName),
    [teams, workspaceId],
  );
}

/** Teams that aren't retired (T11): the ones pickers and the sidebar offer. */
export function useActiveTeams(workspaceId: string): SyncedTeam[] {
  const teams = useTeams(workspaceId);
  return useMemo(() => teams.filter((t) => !t.retiredAt), [teams]);
}

export function useTeamByKey(workspaceId: string, key: string): SyncedTeam | undefined {
  const teams = useSelector(issuesStore, (s) => s.teams);
  // Old keys (from before a rename) keep team links working.
  return useMemo(
    () =>
      teamForKey(
        teams.filter((t) => t.workspaceId === workspaceId),
        key,
      ),
    [teams, workspaceId, key],
  );
}

/** A team's states, ordered by position. */
/** The states a team's issues use: its own, or its parent's when it inherits them (T22). */
export function useWorkflowStates(teamId: string | undefined): SyncedWorkflowState[] {
  const states = useSelector(issuesStore, (s) => s.states);
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(() => {
    const from = teamId ? statesTeamId(teams, teamId) : teamId;
    return states.filter((s) => s.teamId === from).sort((a, b) => a.position - b.position);
  }, [states, teams, teamId]);
}

/** The team and the teams above it: their labels are all offered on its issues (T22). */
export function useLabelTeamIds(teamId: string | undefined): string[] {
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(() => (teamId ? [teamId, ...teamAncestors(teams, teamId)] : []), [teams, teamId]);
}

/** Live sub-teams below a team, at any depth (T22). */
export function useSubTeamIds(teamId: string | undefined): string[] {
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(() => (teamId ? teamDescendants(teams, teamId) : []), [teams, teamId]);
}

/** Every workflow state in the workspace (to resolve an issue's state across teams). */
export function useAllWorkflowStates(workspaceId: string): SyncedWorkflowState[] {
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(() => states.filter((s) => s.workspaceId === workspaceId), [states, workspaceId]);
}

// Reads the workspace's issue source, so the list re-renders only when an issue it returns
// changes, not on every change to any issue (plan 08, CE2).
export function useIssues(query: IssuesQuery): SyncedIssue[] {
  const source = useSource<SyncedIssue>("issue", query.workspaceId);
  const states = useSelector(issuesStore, (s) => s.states);
  const { teamId, assigneeId, creatorId } = query;
  const typesKey = query.stateTypes?.join(",");
  const alsoKey = query.alsoTeamIds?.join(",") ?? "";
  const typeOf = useMemo(() => new Map(states.map((s) => [s.id, s.type])), [states]);
  const issues = useRows(
    source,
    (rows) => {
      const types = typesKey ? new Set(typesKey.split(",")) : null;
      const also = new Set(alsoKey ? alsoKey.split(",") : []);
      return rows.filter(
        (i) =>
          (teamId === undefined || i.teamId === teamId || also.has(i.teamId)) &&
          (assigneeId === undefined || i.assigneeId === assigneeId) &&
          (creatorId === undefined || i.creatorId === creatorId) &&
          (!types || types.has(typeOf.get(i.stateId) ?? "")),
      );
    },
    [teamId, alsoKey, assigneeId, creatorId, typesKey, typeOf],
  );
  return issues as SyncedIssue[];
}

/** Looks up "ENG-12" (case-insensitive team key). */
export function useIssueByIdentifier(
  workspaceId: string,
  identifier: string,
): SyncedIssue | undefined {
  const source = useSource<SyncedIssue>("issue", workspaceId);
  const teams = useSelector(issuesStore, (s) => s.teams);
  const target = useMemo(() => {
    const m = identifier.match(/^([A-Za-z0-9]+)-(\d+)$/);
    if (!m) return undefined;
    const team = teamForKey(
      teams.filter((t) => t.workspaceId === workspaceId),
      m[1] ?? "",
    );
    return team ? { teamId: team.id, number: Number(m[2]) } : undefined;
  }, [teams, workspaceId, identifier]);
  return useRows(
    source,
    (rows) =>
      target
        ? rows.find((i) => i.teamId === target.teamId && i.number === target.number)
        : undefined,
    [target?.teamId, target?.number],
  );
}

export function useLabels(workspaceId: string): SyncedLabel[] {
  const labels = useSelector(issuesStore, (s) => s.labels);
  return useMemo(
    () => labels.filter((l) => l.workspaceId === workspaceId).sort(byName),
    [labels, workspaceId],
  );
}

export function useIssueLabels(issueId: string): SyncedLabel[] {
  const labels = useSelector(issuesStore, (s) => s.labels);
  const joins = useSelector(issuesStore, (s) => s.issueLabels);
  return useMemo(() => {
    const ids = new Set(joins.filter((j) => j.issueId === issueId).map((j) => j.labelId));
    return labels.filter((l) => ids.has(l.id)).sort(byName);
  }, [labels, joins, issueId]);
}

export type ReactionGroup = {
  emoji: string;
  count: number;
  userIds: string[];
  /** The viewer's own reaction with this emoji, if any. */
  mine: string | null;
};

type ReactionRow = { id: string; userId: string; emoji: string; createdAt: string };

/** Reactions grouped by emoji, in the order each emoji was first used. */
export function groupReactions(rows: ReactionRow[], viewerId: string): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup & { first: string }>();
  for (const r of rows) {
    const g = groups.get(r.emoji) ?? {
      emoji: r.emoji,
      count: 0,
      userIds: [],
      mine: null,
      first: r.createdAt,
    };
    g.count++;
    g.userIds.push(r.userId);
    if (r.userId === viewerId) g.mine = r.id;
    if (r.createdAt < g.first) g.first = r.createdAt;
    groups.set(r.emoji, g);
  }
  return [...groups.values()].sort((a, b) => a.first.localeCompare(b.first));
}

export function useCommentReactions(commentId: string, viewerId: string): ReactionGroup[] {
  const reactions = useSelector(issuesStore, (s) => s.commentReactions);
  return useMemo(
    () =>
      groupReactions(
        reactions.filter((r) => r.commentId === commentId),
        viewerId,
      ),
    [reactions, commentId, viewerId],
  );
}

export type CommentThread = { root: SyncedComment; replies: SyncedComment[] };

/** An issue's comment threads, oldest first; replies oldest first within each thread. */
export function useCommentThreads(issueId: string): CommentThread[] {
  return useThreads("issueId", issueId);
}

/** A document's comment threads (DOC17), in the same order. */
export function useDocumentCommentThreads(documentId: string): CommentThread[] {
  return useThreads("documentId", documentId);
}

function useThreads(key: "issueId" | "documentId", id: string): CommentThread[] {
  const comments = useSelector(issuesStore, (s) => s.comments);
  return useMemo(() => {
    const mine = comments
      .filter((c) => c[key] === id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const threads = new Map<string, CommentThread>();
    for (const c of mine) if (!c.parentId) threads.set(c.id, { root: c, replies: [] });
    for (const c of mine) if (c.parentId) threads.get(c.parentId)?.replies.push(c);
    return [...threads.values()];
  }, [comments, key, id]);
}

/** Reactions on an issue grouped by emoji, in the order each emoji was first used. */
export function useIssueReactions(issueId: string, viewerId: string): ReactionGroup[] {
  const reactions = useSelector(issuesStore, (s) => s.reactions);
  return useMemo(
    () =>
      groupReactions(
        reactions.filter((r) => r.issueId === issueId),
        viewerId,
      ),
    [reactions, issueId, viewerId],
  );
}

/**
 * The workspace's people, named the way the viewer prefers (full names, or usernames). Every
 * screen reads people through here, so the preference applies everywhere at once.
 */
export function useUsers(workspaceId: string): SyncedUser[] {
  const users = useSelector(issuesStore, (s) => s.users);
  const fullNames = usePreferences().fullNames;
  return useMemo(
    () =>
      users
        .filter((u) => u.workspaceId === workspaceId)
        .map((u) =>
          !fullNames && u.username ? { ...u, name: u.username, displayName: u.username } : u,
        )
        .sort(byName),
    [users, workspaceId, fullNames],
  );
}

/** People who can be picked for something new: suspended members are left out, unless already picked. */
export function pickableUsers(users: SyncedUser[], keep: readonly (string | null)[] = []) {
  return users.filter((u) => u.status !== "suspended" || keep.includes(u.id));
}

export function useSubIssues(issueId: string): SyncedIssue[] {
  const children = useRowsBy(useSource<SyncedIssue>("issue"), "parentId", issueId);
  return useMemo(() => [...children].sort((a, b) => a.number - b.number), [children]);
}

/** issueId → its labels, for filtering many issues at once. */
export function useLabelsByIssue(workspaceId: string): Map<string, SyncedLabel[]> {
  const labels = useSelector(issuesStore, (s) => s.labels);
  const joins = useSelector(issuesStore, (s) => s.issueLabels);
  return useMemo(() => {
    const byId = new Map(labels.map((l) => [l.id, l]));
    const map = new Map<string, SyncedLabel[]>();
    for (const j of joins) {
      if (j.workspaceId !== workspaceId) continue;
      const label = byId.get(j.labelId);
      if (!label) continue;
      const list = map.get(j.issueId);
      if (list) list.push(label);
      else map.set(j.issueId, [label]);
    }
    return map;
  }, [labels, joins, workspaceId]);
}

export function useTeam(teamId: string | undefined): SyncedTeam | undefined {
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(() => teams.find((t) => t.id === teamId), [teams, teamId]);
}

/** One issue; its component re-renders only when this issue changes. */
export function useIssue(issueId: string | null | undefined): SyncedIssue | undefined {
  return useRow(useSource<SyncedIssue>("issue"), issueId);
}

/** An issue as instant search sees it: identifier, state category and the ids filters use. */
export type IndexedIssue = SearchableIssue & {
  teamId: string;
  stateId: string;
  assigneeId: string | null;
  labelIds: string[];
  createdAt: string;
};

/** The replica's issues in this workspace, ready for `rankIssues` (S2). */
export function useSearchIndex(workspaceId: string): IndexedIssue[] {
  const issues = useSelector(issuesStore, (s) => s.issues);
  const teams = useSelector(issuesStore, (s) => s.teams);
  const states = useSelector(issuesStore, (s) => s.states);
  const joins = useSelector(issuesStore, (s) => s.issueLabels);
  return useMemo(() => {
    const keys = new Map(
      teams.filter((t) => t.workspaceId === workspaceId).map((t) => [t.id, t.key]),
    );
    const types = new Map(states.map((s) => [s.id, s.type]));
    const labels = new Map<string, string[]>();
    for (const j of joins) labels.set(j.issueId, [...(labels.get(j.issueId) ?? []), j.labelId]);
    const out: IndexedIssue[] = [];
    for (const i of issues) {
      const key = keys.get(i.teamId);
      if (!key) continue;
      out.push({
        id: i.id,
        identifier: `${key}-${i.number}`,
        title: i.title,
        stateType: types.get(i.stateId) ?? null,
        updatedAt: i.updatedAt,
        createdAt: i.createdAt,
        teamId: i.teamId,
        stateId: i.stateId,
        assigneeId: i.assigneeId,
        labelIds: labels.get(i.id) ?? [],
      });
    }
    return out;
  }, [issues, teams, states, joins, workspaceId]);
}

/** Every workflow state of every team in the workspace. */
export function useWorkspaceStates(workspaceId: string): SyncedWorkflowState[] {
  const teams = useSelector(issuesStore, (s) => s.teams);
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(() => {
    const ids = new Set(teams.filter((t) => t.workspaceId === workspaceId).map((t) => t.id));
    return states.filter((s) => ids.has(s.teamId));
  }, [teams, states, workspaceId]);
}

/** Teams the person belongs to (not just can see), by name. */
export function useMyTeams(workspaceId: string, principalId: string): SyncedTeam[] {
  const teams = useSelector(issuesStore, (s) => s.teams);
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => {
    const mine = new Set(members.filter((m) => m.principalId === principalId).map((m) => m.teamId));
    return teams.filter((t) => t.workspaceId === workspaceId && mine.has(t.id)).sort(byName);
  }, [teams, members, workspaceId, principalId]);
}

/** A team's member rows (principal ids), for team settings. */
export function useTeamMembers(teamId: string | undefined): SyncedTeamMember[] {
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => members.filter((m) => m.teamId === teamId), [members, teamId]);
}

/** What a team pinned to its home page, in pin order. */
export function useTeamResources(teamId: string | undefined): SyncedTeamResource[] {
  const resources = useSelector(issuesStore, (s) => s.teamResources);
  return useMemo(
    () => resources.filter((r) => r.teamId === teamId).sort((a, b) => a.sortOrder - b.sortOrder),
    [resources, teamId],
  );
}

/** How many of the visible teams each person is on, for the members table. */
export function useTeamMemberCounts(workspaceId: string): Map<string, number> {
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of members)
      if (m.workspaceId === workspaceId)
        counts.set(m.principalId, (counts.get(m.principalId) ?? 0) + 1);
    return counts;
  }, [members, workspaceId]);
}

/** Who can be assigned on a team's issues (T9): see `assignableUsers`. */
export function useAssignableUsers(workspaceId: string, teamId: string | undefined): SyncedUser[] {
  const users = useUsers(workspaceId);
  const team = useSelector(issuesStore, (s) => s.teams.find((t) => t.id === teamId));
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => assignableUsers(users, team, members), [users, team, members]);
}

/** Owner ids per team, for the teams the viewer syncs. */
export function useTeamOwnerIds(workspaceId: string): Map<string, string[]> {
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => {
    const owners = new Map<string, string[]>();
    for (const m of members)
      if (m.workspaceId === workspaceId && m.role === "owner")
        owners.set(m.teamId, [...(owners.get(m.teamId) ?? []), m.principalId]);
    return owners;
  }, [members, workspaceId]);
}

/** Member count per team (teams of this workspace the viewer syncs). */
export function useTeamSizes(workspaceId: string): Map<string, number> {
  const members = useSelector(issuesStore, (s) => s.teamMembers);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of members)
      if (m.workspaceId === workspaceId) counts.set(m.teamId, (counts.get(m.teamId) ?? 0) + 1);
    return counts;
  }, [members, workspaceId]);
}

/** Issue count per team, from the replica (which holds no deleted issues). */
export function useIssueCountsByTeam(workspaceId: string): Map<string, number> {
  return useRows(
    useSource<SyncedIssue>("issue", workspaceId),
    (rows) => {
      const counts = new Map<string, number>();
      for (const i of rows) counts.set(i.teamId, (counts.get(i.teamId) ?? 0) + 1);
      return counts;
    },
    [],
    sameCounts,
  );
}
