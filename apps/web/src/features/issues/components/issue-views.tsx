import { issueIdentifier, type SyncedIssue, type SyncedWorkflowState } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { updateIssue } from "../data/mutations.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { openCreateIssue, useIssuesUi } from "../ui-store.ts";
import { StateIcon } from "./bits.tsx";
import { FindBar, useFindFiltered } from "./find-in-view.tsx";
import { ISSUE_DRAG_TYPE, IssueCard, IssueRow } from "./issue-card.tsx";

type ViewProps = {
  /** Already filtered and sorted. */
  issues: SyncedIssue[];
  /** Groups/columns, in display order. */
  states: SyncedWorkflowState[];
  /** All of the team's states (for glyph progress). */
  teamStates: SyncedWorkflowState[];
  lookups: IssueLookups;
  workspaceKey: string;
  workspaceId: string;
  teamId?: string;
};

function groupByState(issues: SyncedIssue[]) {
  const map = new Map<string, SyncedIssue[]>();
  for (const i of issues) {
    const list = map.get(i.stateId);
    if (list) list.push(i);
    else map.set(i.stateId, [i]);
  }
  return map;
}

/** Moves an issue to another state, with an Undo toast. Shared by board drag and drop. */
function moveIssue(
  workspaceId: string,
  issue: SyncedIssue,
  to: SyncedWorkflowState,
  lookups: IssueLookups,
) {
  const from = issue.stateId;
  if (from === to.id) return;
  void updateIssue(workspaceId, issue.id, { stateId: to.id });
  const key = lookups.teams.get(issue.teamId)?.key ?? "?";
  toast(`${issueIdentifier(key, issue.number)} moved to ${to.name}`, {
    action: {
      label: "Undo",
      onClick: () => void updateIssue(workspaceId, issue.id, { stateId: from }),
    },
  });
}

function IssueBoardView({
  issues,
  states,
  teamStates,
  lookups,
  workspaceKey,
  workspaceId,
  teamId,
}: ViewProps) {
  const groups = useMemo(() => groupByState(issues), [issues]);
  const byId = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const [over, setOver] = useState<string | null>(null);

  return (
    <div
      className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 md:px-5"
      data-testid="issue-board"
    >
      {states.map((state) => {
        const items = groups.get(state.id) ?? [];
        return (
          <section
            key={state.id}
            aria-label={state.name}
            className={cn(
              "flex w-[280px] shrink-0 flex-col rounded-xl bg-subtle transition-colors md:w-[300px]",
              over === state.id && "bg-primary/5 ring-2 ring-primary/25",
            )}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(ISSUE_DRAG_TYPE)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (over !== state.id) setOver(state.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const issue = byId.get(e.dataTransfer.getData(ISSUE_DRAG_TYPE));
              if (issue) moveIssue(workspaceId, issue, state, lookups);
            }}
          >
            <header className="flex h-10 shrink-0 items-center gap-2 px-3">
              <StateIcon state={state} states={teamStates} />
              <h2 className="text-[13px] font-medium">{state.name}</h2>
              <span className="text-[12px] text-muted-foreground tabular-nums">{items.length}</span>
              {teamId && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="ml-auto text-muted-foreground"
                  aria-label={`New issue in ${state.name}`}
                  onClick={() => openCreateIssue({ teamId, stateId: state.id })}
                >
                  <Plus aria-hidden="true" />
                </Button>
              )}
            </header>
            <div className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {items.map((issue) => (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  lookups={lookups}
                  workspaceKey={workspaceKey}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function IssueListView({ issues, states, teamStates, lookups, workspaceKey, teamId }: ViewProps) {
  const groups = useMemo(() => groupByState(issues), [issues]);
  const showEmpty = useIssuesUi((s) => s.showEmptyGroups);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="issue-list">
      {states.map((state) => {
        const items = groups.get(state.id) ?? [];
        if (items.length === 0 && !showEmpty) return null;
        return (
          <section key={state.id} aria-label={state.name}>
            <header className="sticky top-0 z-10 flex h-9 items-center gap-2 border-b border-border/60 bg-subtle/95 px-4 backdrop-blur-sm md:px-5">
              <StateIcon state={state} states={teamStates} />
              <h2 className="text-[13px] font-medium">{state.name}</h2>
              <span className="text-[12px] text-muted-foreground tabular-nums">{items.length}</span>
              {teamId && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="ml-auto text-muted-foreground"
                  aria-label={`New issue in ${state.name}`}
                  onClick={() => openCreateIssue({ teamId, stateId: state.id })}
                >
                  <Plus aria-hidden="true" />
                </Button>
              )}
            </header>
            {items.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                lookups={lookups}
                workspaceKey={workspaceKey}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** Flat list grouped by each issue's own team states (My issues spans teams). */
function CrossTeamIssueListView({
  issues,
  lookups,
  workspaceKey,
}: {
  issues: SyncedIssue[];
  lookups: IssueLookups;
  workspaceKey: string;
}) {
  const TYPE_GROUPS = [
    { label: "In progress", types: ["started"] },
    { label: "Todo", types: ["unstarted"] },
    { label: "Backlog", types: ["backlog", "triage"] },
    { label: "Done", types: ["completed"] },
    { label: "Canceled", types: ["canceled"] },
  ] as const;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="issue-list">
      {TYPE_GROUPS.map((g) => {
        const items = issues.filter((i) =>
          (g.types as readonly string[]).includes(lookups.states.get(i.stateId)?.type ?? ""),
        );
        if (items.length === 0) return null;
        const sample = lookups.states.get(items[0]?.stateId ?? "");
        return (
          <section key={g.label} aria-label={g.label}>
            <header className="sticky top-0 z-10 flex h-9 items-center gap-2 border-b border-border/60 bg-subtle/95 px-4 backdrop-blur-sm md:px-5">
              <StateIcon
                state={sample}
                states={lookups.statesByTeam.get(sample?.teamId ?? "") ?? []}
              />
              <h2 className="text-[13px] font-medium">{g.label}</h2>
              <span className="text-[12px] text-muted-foreground tabular-nums">{items.length}</span>
            </header>
            {items.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                lookups={lookups}
                workspaceKey={workspaceKey}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

// Each view gets Ctrl/⌘+F (find in view, S5) on top of what the page already filtered.
export function IssueBoard(props: ViewProps) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <IssueBoardView {...props} issues={issues} />
    </>
  );
}

export function IssueList(props: ViewProps) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <IssueListView {...props} issues={issues} />
    </>
  );
}

export function CrossTeamIssueList(props: Parameters<typeof CrossTeamIssueListView>[0]) {
  const issues = useFindFiltered(props.issues);
  return (
    <>
      <FindBar />
      <CrossTeamIssueListView {...props} issues={issues} />
    </>
  );
}
