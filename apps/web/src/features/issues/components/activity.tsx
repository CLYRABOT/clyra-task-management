import {
  cycleName,
  issueIdentifier,
  PRIORITIES,
  type Priority,
  type SyncedIssue,
} from "@clyra/domain";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import {
  ArrowRightLeft,
  Box,
  CalendarClock,
  CircleDot,
  Diamond,
  GitFork,
  Link2,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Triangle,
  UserRound,
} from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import {
  type CommentThread,
  useCommentThreads,
  useIssueLabels,
  useIssues,
  useLabels,
} from "../data/hooks.ts";
import { issuesStore } from "../data/store.ts";
import { engineFor } from "../data/sync.ts";
import { relativeTime, shortDate } from "../lib/format.ts";
import type { IssueLookups } from "../lib/lookups.ts";
import { StateIcon } from "./bits.tsx";
import { CycleIcon } from "./cycle-bits.tsx";
import { UserHoverCard } from "./user-hover-card.tsx";

type Change<T = unknown> = { from: T; to: T };
type HistoryEntry = {
  id: string;
  actorId: string | null;
  kind: string;
  changes: Record<string, Change>;
  createdAt: string;
};

/**
 * Fetches the issue's history (lazy model, design §5.4). It refetches when the issue changes, so a
 * teammate's edit shows up here as it lands.
 */
function useIssueHistory(issue: SyncedIssue, labelKey: string) {
  return useQuery({
    queryKey: ["issue-history", issue.workspaceId, issue.id, issue.updatedAt, labelKey],
    queryFn: async () => {
      const lines = await engineFor(issue.workspaceId).batch(
        `model=issue_history&issueId=${issue.id}`,
      );
      return lines.flatMap((l) =>
        "m" in l && l.m === "issue_history" ? [l.d as HistoryEntry] : [],
      );
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

// A long-lived issue can gather thousands of events: show the newest page, older ones on request.
const FEED_PAGE = 50;

const RELATION_TEXT: Record<string, string> = {
  blocks: "marked as blocking",
  related: "related this to",
  duplicate: "marked as a duplicate of",
};

export function IssueActivity({
  issue,
  lookups,
  renderThread,
}: {
  issue: SyncedIssue;
  lookups: IssueLookups;
  /** Comment threads render through the caller: their editor code loads on demand. */
  renderThread: (thread: CommentThread) => ReactNode;
}) {
  const threads = useCommentThreads(issue.id);
  const labels = useLabels(issue.workspaceId);
  const issueLabels = useIssueLabels(issue.id);
  const issues = useIssues({ workspaceId: issue.workspaceId });
  const labelKey = issueLabels.map((l) => l.id).join(",");
  const { data: history = [], isPending } = useIssueHistory(issue, labelKey);
  // Keyed by issue, so opening another issue starts from one page again.
  const [paging, setPaging] = useState({ issueId: issue.id, limit: FEED_PAGE });
  const limit = paging.issueId === issue.id ? paging.limit : FEED_PAGE;

  const labelName = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels]);
  const projects = useSelector(issuesStore, (st) => st.projects);
  const milestones = useSelector(issuesStore, (st) => st.milestones);
  const cycles = useSelector(issuesStore, (st) => st.cycles);
  const cycleLabel = (id: unknown) => {
    const c = cycles.find((x) => x.id === id);
    return c ? cycleName(c) : "a cycle";
  };
  const nameIn = (rows: { id: string; name: string }[], id: unknown, fallback: string) =>
    rows.find((r) => r.id === id)?.name ?? fallback;
  const issueById = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const identifierOf = (id: unknown) => {
    const other = typeof id === "string" ? issueById.get(id) : undefined;
    if (!other) return "an issue";
    return issueIdentifier(lookups.teams.get(other.teamId)?.key ?? "?", other.number);
  };
  const userName = (id: unknown) =>
    typeof id === "string" ? (lookups.users.get(id)?.name ?? "someone") : "nobody";
  const states = lookups.statesByTeam.get(issue.teamId) ?? [];

  /** One readable line per changed field; several fields changed at once become several lines. */
  function describe(entry: HistoryEntry): { icon: ReactNode; text: ReactNode }[] {
    if (entry.kind === "created") return [{ icon: <Plus />, text: "created the issue" }];
    if (entry.kind === "deleted") return [{ icon: <Trash2 />, text: "deleted the issue" }];
    if (entry.kind === "restored") return [{ icon: <Plus />, text: "restored the issue" }];
    if (entry.kind === "labels") {
      const c = entry.changes.labels as Change<string[]> | undefined;
      const from = new Set(c?.from ?? []);
      const to = new Set(c?.to ?? []);
      const added = [...to].filter((id) => !from.has(id));
      const removed = [...from].filter((id) => !to.has(id));
      const names = (ids: string[]) => (
        <>
          {ids.map((id, i) => (
            <Fragment key={id}>
              {i > 0 && ", "}
              <Strong>{labelName.get(id)?.name ?? "a label"}</Strong>
            </Fragment>
          ))}
        </>
      );
      return [
        ...(added.length ? [{ icon: <Tag />, text: <>added {names(added)}</> }] : []),
        ...(removed.length ? [{ icon: <Tag />, text: <>removed {names(removed)}</> }] : []),
      ];
    }
    if (entry.kind === "relation") {
      const c = entry.changes.relation as Change<{ type: string; issueId: string } | null>;
      const rel = c?.to ?? c?.from;
      if (!rel) return [];
      const verb = c?.to ? (RELATION_TEXT[rel.type] ?? "linked") : "removed the relation to";
      return [
        {
          icon: <Link2 />,
          text: (
            <>
              {verb} <Strong>{identifierOf(rel.issueId)}</Strong>
            </>
          ),
        },
      ];
    }
    const lines: { icon: ReactNode; text: ReactNode }[] = [];
    for (const [field, change] of Object.entries(entry.changes)) {
      const { from, to } = change;
      switch (field) {
        case "stateId": {
          const a = states.find((s) => s.id === from);
          const b = states.find((s) => s.id === to);
          lines.push({
            icon: <StateIcon state={b} states={states} />,
            text: (
              <>
                moved from <Strong>{a?.name ?? "another state"}</Strong> to{" "}
                <Strong>{b?.name ?? "another state"}</Strong>
              </>
            ),
          });
          break;
        }
        case "assigneeId":
          lines.push({
            icon: <UserRound />,
            text: to ? (
              <>
                assigned to <Strong>{userName(to)}</Strong>
              </>
            ) : (
              <>
                removed assignee <Strong>{userName(from)}</Strong>
              </>
            ),
          });
          break;
        case "priority":
          lines.push({
            icon: <PriorityIcon level={(to as Priority) ?? 0} />,
            text: to ? (
              <>
                set priority to <Strong>{PRIORITIES[to as Priority]?.label}</Strong>
              </>
            ) : (
              "removed priority"
            ),
          });
          break;
        case "estimate":
          lines.push({
            icon: <Triangle />,
            text:
              to === null ? (
                "removed the estimate"
              ) : (
                <>
                  set estimate to <Strong>{String(to)} points</Strong>
                </>
              ),
          });
          break;
        case "dueDate":
          lines.push({
            icon: <CalendarClock />,
            text: to ? (
              <>
                set due date to <Strong>{shortDate(String(to))}</Strong>
              </>
            ) : (
              "removed the due date"
            ),
          });
          break;
        case "parentId":
          lines.push({
            icon: <GitFork />,
            text: to ? (
              <>
                made this a sub-issue of <Strong>{identifierOf(to)}</Strong>
              </>
            ) : (
              <>
                removed parent <Strong>{identifierOf(from)}</Strong>
              </>
            ),
          });
          break;
        case "title":
          lines.push({
            icon: <Pencil />,
            text: (
              <>
                changed the title to <Strong>{String(to)}</Strong>
              </>
            ),
          });
          break;
        case "description":
          lines.push({ icon: <Pencil />, text: "updated the description" });
          break;
        case "projectId":
          lines.push({
            icon: <Box />,
            text: to ? (
              <>
                added to project <Strong>{nameIn(projects, to, "a project")}</Strong>
              </>
            ) : (
              <>
                removed from project <Strong>{nameIn(projects, from, "a project")}</Strong>
              </>
            ),
          });
          break;
        case "cycleId":
          lines.push({
            icon: <CycleIcon phase="past" />,
            text:
              from && to ? (
                <>
                  moved from <Strong>{cycleLabel(from)}</Strong> to{" "}
                  <Strong>{cycleLabel(to)}</Strong>
                </>
              ) : to ? (
                <>
                  added to <Strong>{cycleLabel(to)}</Strong>
                </>
              ) : (
                <>
                  removed from <Strong>{cycleLabel(from)}</Strong>
                </>
              ),
          });
          break;
        case "milestoneId":
          // Cleared as a side effect of leaving a project: the project line already says it.
          if (!to && entry.changes.projectId) break;
          lines.push({
            icon: <Diamond />,
            text: to ? (
              <>
                set milestone to <Strong>{nameIn(milestones, to, "a milestone")}</Strong>
              </>
            ) : (
              <>
                removed milestone <Strong>{nameIn(milestones, from, "a milestone")}</Strong>
              </>
            ),
          });
          break;
        case "teamId":
          lines.push({
            icon: <ArrowRightLeft />,
            text: (
              <>
                moved to <Strong>{lookups.teams.get(String(to))?.name ?? "another team"}</Strong>
              </>
            ),
          });
          break;
        default:
          break;
      }
    }
    return lines;
  }

  const rows = history.flatMap((entry) =>
    describe(entry).map((line, i) => ({ key: `${entry.id}:${i}`, entry, ...line })),
  );
  // Comment threads sit in the feed at the time they were started, like events.
  const feed = [
    ...rows.map((r) => ({ at: r.entry.createdAt, row: r, thread: null })),
    ...threads.map((t) => ({ at: t.root.createdAt, row: null, thread: t })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const hiddenCount = Math.max(0, feed.length - limit);
  const shown = hiddenCount > 0 ? feed.slice(hiddenCount) : feed;

  return (
    <ol className="flex flex-col gap-3 text-[13px] text-muted-foreground" aria-busy={isPending}>
      {hiddenCount > 0 && (
        <li>
          <button
            type="button"
            onClick={() => setPaging({ issueId: issue.id, limit: limit + FEED_PAGE })}
            className="rounded-md px-1.5 py-0.5 font-medium text-foreground outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            Show older activity ({hiddenCount})
          </button>
        </li>
      )}
      {shown.map(({ row, thread }) => {
        if (thread)
          return (
            <li key={thread.root.id} className="text-foreground">
              {renderThread(thread)}
            </li>
          );
        if (!row) return null;
        const { key, entry, icon, text } = row;
        const actor = entry.actorId ? lookups.users.get(entry.actorId) : undefined;
        return (
          <li key={key} className="flex min-w-0 items-start gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center [&_svg]:size-3.5">
              {entry.kind === "created" ? (
                <UserAvatar id={actor?.id} name={actor?.name ?? "Someone"} image={actor?.image} />
              ) : (
                icon
              )}
            </span>
            <span className="min-w-0 leading-5">
              {actor ? (
                <UserHoverCard user={actor}>
                  <button type="button" className="font-medium text-foreground hover:underline">
                    {actor.name}
                  </button>
                </UserHoverCard>
              ) : (
                // No actor: the cycle scheduler (or another system job) made the change.
                <Strong>{entry.actorId ? "Someone" : "Clyra"}</Strong>
              )}{" "}
              {text}
              <span aria-hidden="true"> · </span>
              <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString()}>
                {relativeTime(entry.createdAt)}
              </time>
            </span>
          </li>
        );
      })}
      {!isPending && feed.length === 0 && (
        <li className="flex items-center gap-2">
          <CircleDot className="size-3.5" aria-hidden="true" />
          No activity yet
        </li>
      )}
    </ol>
  );
}

function Strong({ children }: { children: ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}
