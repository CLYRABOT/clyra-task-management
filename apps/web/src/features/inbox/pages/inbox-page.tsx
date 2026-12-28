/**
 * The inbox: notifications grouped per issue, project or initiative on the left, the selected
 * one on the right (below md, one or the other). Opening a row marks it read. Keys: J/K or the
 * arrows to move, U read/unread, Alt+U all read, Backspace delete, Shift+Backspace delete read,
 * H snooze.
 */
import { issueIdentifier } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, BellOff, MailOpen, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InboxInvitations } from "#/features/invitations/index.ts";
import {
  deleteNotifications,
  deleteReadNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
  relativeTime,
  snoozeNotifications,
  useDocuments,
  useInitiatives,
  useIssueLookups,
  useIssues,
  useMinuteClock,
  useNotifications,
  useProjects,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { HeaderSlotProvider } from "#/shared/lib/header-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { InboxDetail } from "../components/inbox-detail.tsx";
import { InboxOptionsMenu } from "../components/inbox-options-menu.tsx";
import { InboxRow } from "../components/inbox-row.tsx";
import { SnoozeMenu } from "../components/snooze-menu.tsx";
import { buildInboxRows, describeNotification, type InboxRow as Row } from "../model/rows.ts";
import { useInboxView } from "../store.ts";

/**
 * Inbox keys act only from the list pane or with nothing focused: in the embedded issue, Backspace
 * and letters belong to whatever has focus there.
 */
function ownsKey(target: EventTarget | null, listPane: HTMLElement | null) {
  const el = target as HTMLElement | null;
  if (!el || el === document.body) return true;
  if (el.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]"))
    return false;
  return Boolean(listPane?.contains(el));
}

export function InboxPage({ selected }: { selected?: string | undefined }) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const view = useInboxView();
  const invitations = useMe().pendingInvitations;
  const now = useMinuteClock();
  const notifications = useNotifications(workspace.id);
  const lookups = useIssueLookups(workspace.id);
  const issues = useIssues({ workspaceId: workspace.id });
  const projects = useProjects(workspace.id);
  const initiatives = useInitiatives(workspace.id);
  const documents = useDocuments(workspace.id);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const listPane = useRef<HTMLElement>(null);

  const issueById = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const rows = useMemo(() => {
    const projectIds = new Set(projects.map((p) => p.id));
    const initiativeIds = new Set(initiatives.map((i) => i.id));
    const documentIds = new Set(documents.map((d) => d.id));
    return buildInboxRows(notifications, {
      ...view,
      now,
      // The open row keeps its place while it's read, so "unread first" doesn't move it away.
      stickyKey: selected,
      exists: (s) =>
        s.kind === "issue"
          ? issueById.has(s.id)
          : s.kind === "project"
            ? projectIds.has(s.id)
            : s.kind === "document"
              ? documentIds.has(s.id)
              : initiativeIds.has(s.id),
    });
  }, [notifications, view, now, issueById, projects, initiatives, documents, selected]);

  const current = rows.find((r) => r.key === selected);
  const select = useCallback(
    (key: string | undefined) =>
      void navigate({
        to: "/$workspace/inbox",
        params: { workspace: workspace.urlKey },
        search: key ? { item: key } : {},
        replace: true,
      }),
    [navigate, workspace.urlKey],
  );

  // Opening a row reads it. Keyed on the row, so marking it unread again (U) sticks.
  // Keyed on the row and its newest notification: one arriving while it's open is read too, but
  // marking it unread (U) sticks.
  const readKey = useRef<string | null>(null);
  useEffect(() => {
    if (!current) {
      readKey.current = null;
      return;
    }
    const key = `${current.key}:${current.latest.id}`;
    if (readKey.current === key) return;
    readKey.current = key;
    if (current.unread) void markNotificationsRead(workspace.id, current.ids).catch(() => {});
  }, [current, workspace.id]);

  // Only the rows near the viewport are mounted; the open row always is, so the listbox's
  // aria-activedescendant points at a real element.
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
    return { title, detail };
  };

  /** After the current row goes away (deleted), select the one that took its place. */
  const neighbour = (key: string) => {
    const i = rows.findIndex((r) => r.key === key);
    return rows[i + 1]?.key ?? rows[i - 1]?.key;
  };
  const remove = (row: Row) => {
    select(neighbour(row.key));
    void deleteNotifications(workspace.id, row.ids).catch(() => {});
  };
  const toggleRead = (row: Row) => {
    void markNotificationsRead(workspace.id, row.ids, row.unread).catch(() => {});
  };
  const snooze = (row: Row, until: Date | null) => {
    if (until && !view.showSnoozed) select(neighbour(row.key));
    void snoozeNotifications(workspace.id, row.ids, until).catch(() => {});
  };

  const latest = useRef({ rows, current, select, remove, toggleRead });
  latest.current = { rows, current, select, remove, toggleRead };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.defaultPrevented || !ownsKey(e.target, listPane.current))
        return;
      const { rows, current, select, remove, toggleRead } = latest.current;
      const index = current ? rows.indexOf(current) : -1;
      const move = (by: number) => {
        const next = rows[Math.min(rows.length - 1, Math.max(0, index + by))];
        if (next) select(next.key);
      };
      if (e.altKey) {
        if (e.code === "KeyU") {
          e.preventDefault();
          void markAllNotificationsRead(workspace.id).catch(() => {});
        }
        return;
      }
      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          move(index === -1 ? 0 : 1);
          return;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          move(index === -1 ? 0 : -1);
          return;
        case "u":
          if (current) {
            e.preventDefault();
            toggleRead(current);
          }
          return;
        case "h":
          if (current) {
            e.preventDefault();
            setSnoozeOpen(true);
          }
          return;
        case "Backspace":
        case "Delete":
          if (e.shiftKey) {
            e.preventDefault();
            void deleteReadNotifications(workspace.id).catch(() => {});
          } else if (current) {
            e.preventDefault();
            remove(current);
          }
          return;
        case "Escape":
          if (current) select(undefined);
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspace.id]);

  return (
    <div className="flex min-h-0 flex-1">
      <section
        ref={listPane}
        aria-label="Notifications"
        className={cn(
          "flex min-h-0 w-full flex-col",
          rows.length > 0 && "xl:w-96 xl:shrink-0 xl:border-r",
          current && "hidden xl:flex",
        )}
      >
        {/* The detail pane shows presence for the open item, so the list header leaves it out. */}
        <HeaderSlotProvider value={null}>
          <PageHeader
            actions={
              <>
                <SnoozeMenu
                  open={snoozeOpen}
                  onOpenChange={setSnoozeOpen}
                  disabled={!current}
                  snoozed={Boolean(current?.snoozedUntil)}
                  onSnooze={(until) => current && snooze(current, until)}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 text-muted-foreground"
                  aria-label={current?.unread ? "Mark as read" : "Mark as unread"}
                  title="Read or unread (U)"
                  disabled={!current}
                  onClick={() => current && toggleRead(current)}
                >
                  <MailOpen className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 text-muted-foreground"
                  aria-label="Delete notification"
                  title="Delete (Backspace)"
                  disabled={!current}
                  onClick={() => current && remove(current)}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
                <InboxOptionsMenu
                  onMarkAllRead={() => void markAllNotificationsRead(workspace.id).catch(() => {})}
                  onDeleteRead={() => void deleteReadNotifications(workspace.id).catch(() => {})}
                />
              </>
            }
          >
            <h1 className="font-medium">Inbox</h1>
          </PageHeader>
        </HeaderSlotProvider>
        {invitations.length > 0 && <InboxInvitations invitations={invitations} />}
        {rows.length === 0 && invitations.length > 0 ? null : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-subtle text-muted-foreground">
              <BellOff className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">You're all caught up</h2>
              <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">
                Mentions, assignments and changes on issues you follow show up here.
              </p>
            </div>
          </div>
        ) : (
          <div
            role="listbox"
            aria-label="Inbox"
            aria-activedescendant={current ? `inbox-row-${current.key}` : undefined}
            tabIndex={0}
            ref={listRef}
            className="min-h-0 flex-1 overflow-y-auto outline-none"
          >
            {before > 0 && <div style={{ height: before }} />}
            {visible.map((v) => {
              const row = rows[v.index];
              if (!row) return null;
              const { title, detail } = text(row);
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
                  actorId={row.latest.actorId}
                  actorName={actor?.name ?? (row.latest.actorId ? "Someone" : "Clyra")}
                  actorImage={actor?.image ?? null}
                  selected={row.key === current?.key}
                  onSelect={() => select(row.key)}
                />
              );
            })}
            {after > 0 && <div style={{ height: after }} />}
          </div>
        )}
      </section>
      <section
        aria-label="Notification details"
        className={cn(
          "min-w-0 flex-1 flex-col",
          current ? "flex" : rows.length > 0 ? "hidden xl:flex" : "hidden",
        )}
      >
        {current ? (
          <>
            <div className="flex h-10 shrink-0 items-center border-b px-2 xl:hidden">
              <Button variant="ghost" size="sm" onClick={() => select(undefined)}>
                <ArrowLeft aria-hidden="true" /> Inbox
              </Button>
            </div>
            <InboxDetail subject={current.subject} />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
            {rows.length > 0 ? "Select a notification (J and K move through them)" : null}
          </div>
        )}
      </section>
    </div>
  );
}
