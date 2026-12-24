/**
 * Read hooks over the local store. Every issue screen reads data only through these, so the
 * sync engine can replace the store without touching components.
 */
import type {
  SyncedIssue,
  SyncedLabel,
  SyncedTeam,
  SyncedUser,
  SyncedWorkflowState,
  WorkflowStateType,
} from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import { useMemo } from "react";
import { issuesStore } from "./store.ts";

export type IssuesQuery = {
  workspaceId: string;
  teamId?: string;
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

export function useTeamByKey(workspaceId: string, key: string): SyncedTeam | undefined {
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(
    () =>
      teams.find((t) => t.workspaceId === workspaceId && t.key.toLowerCase() === key.toLowerCase()),
    [teams, workspaceId, key],
  );
}

/** A team's states, ordered by position. */
export function useWorkflowStates(teamId: string | undefined): SyncedWorkflowState[] {
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(
    () => states.filter((s) => s.teamId === teamId).sort((a, b) => a.position - b.position),
    [states, teamId],
  );
}

/** Every workflow state in the workspace (to resolve an issue's state across teams). */
export function useAllWorkflowStates(workspaceId: string): SyncedWorkflowState[] {
  const states = useSelector(issuesStore, (s) => s.states);
  return useMemo(() => states.filter((s) => s.workspaceId === workspaceId), [states, workspaceId]);
}

export function useIssues(query: IssuesQuery): SyncedIssue[] {
  const issues = useSelector(issuesStore, (s) => s.issues);
  const states = useSelector(issuesStore, (s) => s.states);
  const { workspaceId, teamId, assigneeId, creatorId } = query;
  const typesKey = query.stateTypes?.join(",");
  return useMemo(() => {
    const types = typesKey ? new Set(typesKey.split(",")) : null;
    const typeOf = new Map(states.map((s) => [s.id, s.type]));
    return issues.filter(
      (i) =>
        i.workspaceId === workspaceId &&
        (teamId === undefined || i.teamId === teamId) &&
        (assigneeId === undefined || i.assigneeId === assigneeId) &&
        (creatorId === undefined || i.creatorId === creatorId) &&
        (!types || types.has(typeOf.get(i.stateId) ?? "")),
    );
  }, [issues, states, workspaceId, teamId, assigneeId, creatorId, typesKey]);
}

/** Looks up "ENG-12" (case-insensitive team key). */
export function useIssueByIdentifier(
  workspaceId: string,
  identifier: string,
): SyncedIssue | undefined {
  const issues = useSelector(issuesStore, (s) => s.issues);
  const teams = useSelector(issuesStore, (s) => s.teams);
  return useMemo(() => {
    const m = identifier.match(/^([A-Za-z0-9]+)-(\d+)$/);
    if (!m) return undefined;
    const team = teams.find(
      (t) => t.workspaceId === workspaceId && t.key.toLowerCase() === m[1]?.toLowerCase(),
    );
    if (!team) return undefined;
    const number = Number(m[2]);
    return issues.find((i) => i.teamId === team.id && i.number === number);
  }, [issues, teams, workspaceId, identifier]);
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

/** Reactions on an issue grouped by emoji, in the order each emoji was first used. */
export function useIssueReactions(issueId: string, viewerId: string): ReactionGroup[] {
  const reactions = useSelector(issuesStore, (s) => s.reactions);
  return useMemo(() => {
    const groups = new Map<string, ReactionGroup & { first: string }>();
    for (const r of reactions) {
      if (r.issueId !== issueId) continue;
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
  }, [reactions, issueId, viewerId]);
}

export function useUsers(workspaceId: string): SyncedUser[] {
  const users = useSelector(issuesStore, (s) => s.users);
  return useMemo(
    () => users.filter((u) => u.workspaceId === workspaceId).sort(byName),
    [users, workspaceId],
  );
}

export function useSubIssues(issueId: string): SyncedIssue[] {
  const issues = useSelector(issuesStore, (s) => s.issues);
  return useMemo(
    () => issues.filter((i) => i.parentId === issueId).sort((a, b) => a.number - b.number),
    [issues, issueId],
  );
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

export function useIssue(issueId: string | null | undefined): SyncedIssue | undefined {
  const issues = useSelector(issuesStore, (s) => s.issues);
  return useMemo(() => issues.find((i) => i.id === issueId), [issues, issueId]);
}
