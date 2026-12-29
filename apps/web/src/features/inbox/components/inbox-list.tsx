/**
 * The inbox's rows, virtualized: only the rows near the viewport are mounted. The open row always
 * is, so the listbox's aria-activedescendant points at a real element.
 */
import {
  issueIdentifier,
  type SyncedDocument,
  type SyncedInitiative,
  type SyncedIssue,
  type SyncedProject,
} from "@clyra/domain";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { BellOff, FileText, Target } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import {
  ProjectIcon,
  relativeTime,
  StateIcon,
  type useIssueLookups,
} from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import type { InboxTab } from "../model/filters.ts";
import { describeNotification, type InboxRow as Row } from "../model/rows.ts";
import { InboxRow, NotificationAvatar } from "./inbox-row.tsx";

export function InboxList({
  rows,
  current,
  onSelect,
  lookups,
  issueById,
  projects,
  initiatives,
  documents,
  showStatus,
  showPriority,
  now,
}: {
  rows: Row[];
  current: Row | undefined;
  onSelect: (key: string) => void;
  lookups: ReturnType<typeof useIssueLookups>;
  issueById: Map<string, SyncedIssue>;
  projects: SyncedProject[];
  initiatives: SyncedInitiative[];
  documents: SyncedDocument[];
  showStatus: boolean;
  showPriority: boolean;
  now: number;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const currentIndex = current ? rows.indexOf(current) : -1;
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      return currentIndex >= 0 && !indexes.includes(currentIndex)
        ? [...indexes, currentIndex].sort((a, b) => a - b)
        : indexes;
    },
    [currentIndex],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 62,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 10,
    rangeExtractor,
  });
  useEffect(() => {
    if (currentIndex >= 0) virtualizer.scrollToIndex(currentIndex, { align: "auto" });
  }, [currentIndex, virtualizer]);
  const visible = virtualizer.getVirtualItems();
  const before = visible[0]?.start ?? 0;
  const after = virtualizer.getTotalSize() - (visible.at(-1)?.end ?? 0);

  const userName = (id: string | null) => (id && lookups.users.get(id)?.name) || "Someone";
  const text = (row: Row) => {
    const issue = row.subject.kind === "issue" ? issueById.get(row.subject.id) : undefined;
    const title =
      row.subject.kind === "issue"
        ? issue
          ? `${issueIdentifier(lookups.teams.get(issue.teamId)?.key ?? "", issue.number)} ${issue.title}`
          : "Issue"
        : row.subject.kind === "project"
          ? (projects.find((p) => p.id === row.subject.id)?.name ?? "Project")
          : row.subject.kind === "document"
            ? documents.find((d) => d.id === row.subject.id)?.title || "Untitled"
            : (initiatives.find((i) => i.id === row.subject.id)?.name ?? "Initiative");
    const detail = describeNotification(
      row.latest,
      {
        userName,
        stateName: (id) => (typeof id === "string" ? (lookups.states.get(id)?.name ?? null) : null),
        teamName: (id) => (id ? (lookups.teams.get(id)?.name ?? null) : null),
      },
      issue?.teamId ?? null,
    );
    return { title, detail, issue };
  };

  /** Right of the row: the issue's status, or what kind of thing it is. */
  const subjectIcon = (row: Row, issue: ReturnType<typeof text>["issue"]) => {
    if (issue) {
      if (!showStatus || !issue.stateId) return null;
      const state = lookups.states.get(issue.stateId);
      return <StateIcon state={state} states={lookups.statesByTeam.get(issue.teamId) ?? []} />;
    }
    if (row.subject.kind === "document") return <FileText aria-hidden="true" />;
    if (row.subject.kind === "initiative") return <Target aria-hidden="true" />;
    const project = lookups.projects.get(row.subject.id);
    return project ? <ProjectIcon project={project} /> : null;
  };

  return (
    <div
      role="listbox"
      aria-label="Inbox"
      aria-activedescendant={current ? `inbox-row-${current.key}` : undefined}
      tabIndex={0}
      ref={listRef}
      className="min-h-0 flex-1 overflow-y-auto pb-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {before > 0 && <div style={{ height: before }} />}
      {visible.map((v) => {
        const row = rows[v.index];
        if (!row) return null;
        const { title, detail, issue } = text(row);
        const actor = row.latest.actorId ? lookups.users.get(row.latest.actorId) : undefined;
        return (
          <InboxRow
            key={v.key}
            ref={virtualizer.measureElement}
            index={v.index}
            row={row}
            title={title}
            detail={detail}
            time={relativeTime(row.latest.createdAt, now)}
            avatar={
              <NotificationAvatar
                type={row.latest.type}
                actorId={row.latest.actorId}
                actorName={actor?.name ?? (row.latest.actorId ? "Someone" : "Clyra")}
                actorImage={actor?.image ?? null}
              />
            }
            subjectIcon={subjectIcon(row, issue)}
            priorityIcon={
              showPriority && issue && issue.priority > 0 ? (
                <PriorityIcon level={issue.priority} className="size-3.5" />
              ) : null
            }
            selected={row.key === current?.key}
            onSelect={() => onSelect(row.key)}
          />
        );
      })}
      {after > 0 && <div style={{ height: after }} />}
    </div>
  );
}

/** No rows: either the filters hide everything, or there's nothing to see. */
export function InboxEmpty({ narrowed, tab }: { narrowed: boolean; tab: InboxTab | null }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex size-10 items-center justify-center rounded-full bg-subtle text-muted-foreground">
        <BellOff className="size-5" aria-hidden="true" />
      </div>
      {narrowed ? (
        <div>
          <h2 className="text-sm font-semibold">No notifications match</h2>
          <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">
            Clear the filters or show read notifications to see more.
          </p>
        </div>
      ) : (
        <div>
          <h2 className="text-sm font-semibold">You're all caught up</h2>
          <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">
            {tab === "priority"
              ? "Assignments, mentions and anything that needs you show up here."
              : "Mentions, assignments and changes on issues you follow show up here."}
          </p>
        </div>
      )}
    </div>
  );
}
