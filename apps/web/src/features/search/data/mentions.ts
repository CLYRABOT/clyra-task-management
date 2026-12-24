import type { SyncedLabel, SyncedTeam, SyncedUser, SyncedWorkflowState } from "@clyra/domain";

/** An @mention resolved to a filter chip (S4). */
export type Chip =
  | { kind: "team"; token: string; id: string; label: string }
  | { kind: "user"; token: string; id: string; label: string }
  | { kind: "state"; token: string; name: string; label: string }
  | { kind: "label"; token: string; name: string; label: string }
  | { kind: "none"; token: string; label: string };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "-");

/** First match wins: team key or name, then a person, then a status, then a label. */
export function resolveMention(
  token: string,
  data: {
    teams: SyncedTeam[];
    users: SyncedUser[];
    states: SyncedWorkflowState[];
    labels: SyncedLabel[];
  },
): Chip {
  const team = data.teams.find((t) => t.key.toLowerCase() === token || norm(t.name) === token);
  if (team) return { kind: "team", token, id: team.id, label: `Team: ${team.name}` };
  const user = data.users.find(
    (u) => u.username === token || norm(u.name) === token || norm(u.name).split("-")[0] === token,
  );
  if (user) return { kind: "user", token, id: user.id, label: `Assignee: ${user.name}` };
  const state = data.states.find((s) => norm(s.name) === token);
  if (state) return { kind: "state", token, name: state.name, label: `Status: ${state.name}` };
  const label = data.labels.find((l) => norm(l.name) === token);
  if (label) return { kind: "label", token, name: label.name, label: `Label: ${label.name}` };
  return { kind: "none", token, label: `No match for @${token}` };
}

/** Does an issue pass every resolved chip? Label chips need the issue's labels. */
export function passesChips(
  issue: { teamId: string; assigneeId: string | null; stateId: string; labelIds?: string[] },
  chips: Chip[],
  stateName: (id: string) => string | undefined,
  labelName: (id: string) => string | undefined,
): boolean {
  return chips.every((c) => {
    switch (c.kind) {
      case "team":
        return issue.teamId === c.id;
      case "user":
        return issue.assigneeId === c.id;
      case "state":
        return stateName(issue.stateId) === c.name;
      case "label":
        return (issue.labelIds ?? []).some((l) => labelName(l) === c.name);
      case "none":
        return true;
    }
  });
}
