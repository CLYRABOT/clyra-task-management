/**
 * The inbox: notifications grouped per issue, project or initiative on the left, split into
 * Priority and Other tabs, the selected one on the right (below xl, one or the other). Opening a
 * row marks it read. Keys: J/K or the arrows to move, U read/unread, Alt+U all read, Backspace
 * delete, Shift+Backspace delete read, H snooze, F filter.
 */
import { issueIdentifier } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowLeft,
  BellOff,
  Ellipsis,
  FileText,
  Inbox,
  MailOpen,
  Target,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InboxInvitations } from "#/features/invitations/index.ts";
import {
  deleteAllNotifications,
  deleteNotifications,
  deleteReadNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
  ProjectIcon,
  relativeTime,
  StateIcon,
  snoozeNotifications,
  useDocuments,
  useInitiatives,
  useIssueLookups,
  useIssues,
  useMinuteClock,
  useMyTeams,
  useNotifications,
  useProjects,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { EmbeddedHeaderProvider } from "#/shared/lib/embedded-header.tsx";
import { HeaderSlotProvider } from "#/shared/lib/header-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { InboxActionsMenu } from "../components/inbox-actions-menu.tsx";
import { InboxDetail } from "../components/inbox-detail.tsx";
import { InboxDisplayMenu } from "../components/inbox-display-menu.tsx";
import { InboxFilterBar } from "../components/inbox-filter-bar.tsx";
import { InboxFilterMenu } from "../components/inbox-filter-menu.tsx";
import { InboxRow, NotificationAvatar } from "../components/inbox-row.tsx";
import { SnoozeMenu } from "../components/snooze-menu.tsx";
import { useInboxFacets } from "../components/use-inbox-facets.tsx";
import { hasFilters, INBOX_TABS, type InboxFilters } from "../model/filters.ts";
import {
  buildInboxRows,
  describeNotification,
  type InboxSubject,
  type InboxRow as Row,
} from "../model/rows.ts";
import { setInboxView, useInboxView } from "../store.ts";

const TAB_LABELS = { priority: "Priority", other: "Other" } as const;
const setFilters = (filters: InboxFilters) => setInboxView({ filters });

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
  const me = useMe();
  const invitations = me.pendingInvitations;
  const myTeams = useMyTeams(workspace.id, me.user.id);
  const now = useMinuteClock();
  const notifications = useNotifications(workspace.id);
  const lookups = useIssueLookups(workspace.id);
  const issues = useIssues({ workspaceId: workspace.id });
  const projects = useProjects(workspace.id);
  const initiatives = useInitiatives(workspace.id);
  const documents = useDocuments(workspace.id);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const listPane = useRef<HTMLElement>(null);

  const issueById = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const exists = useMemo(() => {
    const projectIds = new Set(projects.map((p) => p.id));
    const initiativeIds = new Set(initiatives.map((i) => i.id));
    const documentIds = new Set(documents.map((d) => d.id));
    return (s: InboxSubject) =>
      s.kind === "issue"
        ? issueById.has(s.id)
        : s.kind === "project"
          ? projectIds.has(s.id)
          : s.kind === "document"
            ? documentIds.has(s.id)
            : initiativeIds.has(s.id);
  }, [issueById, projects, initiatives, documents]);
  const tab = view.tabs ? view.tab : null;
  const facets = useInboxFacets({
    workspaceId: workspace.id,
    notifications,
    filters: view.filters,
    tab,
    showSnoozed: view.showSnoozed,
    now,
    exists,
    issueById,
    projects,
    initiatives,
    documents,
    myTeams,
  });
  const rows = useMemo(
    () =>
      buildInboxRows(notifications, {
        showSnoozed: view.showSnoozed,
        unreadFirst: view.unreadFirst,
        unreadOnly: view.unreadOnly,
        tab,
        match: facets.match,
        now,
        // The open row keeps its place while it's read, so "unread first" doesn't move it away.
        stickyKey: selected,
        exists,
      }),
    [notifications, view, tab, facets.match, now, selected, exists],
  );
  const narrowed = view.unreadOnly || hasFilters(view.filters);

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
    return { title, detail, issue };
  };

  /** Right of the row: the issue's status, or what kind of thing it is. */
  const subjectIcon = (row: Row, issue: ReturnType<typeof text>["issue"]) => {
    if (issue) {
      if (!view.showStatus || !issue.stateId) return null;
      const state = lookups.states.get(issue.stateId);
      return <StateIcon state={state} states={lookups.statesByTeam.get(issue.teamId) ?? []} />;
    }
    if (row.subject.kind === "document") return <FileText aria-hidden="true" />;
    if (row.subject.kind === "initiative") return <Target aria-hidden="true" />;
    const project = lookups.projects.get(row.subject.id);
    return project ? <ProjectIcon project={project} /> : null;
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
        case "f":
          e.preventDefault();
          setFilterOpen(true);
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
          "xl:w-[420px] xl:shrink-0 xl:border-r",
          current && "hidden xl:flex",
        )}
      >
        {/* The detail pane shows presence for the open item, so the list header leaves it out. */}
        <HeaderSlotProvider value={null}>
          <PageHeader
            actions={
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn(
                    "relative size-7 text-muted-foreground",
                    view.unreadOnly && "bg-accent text-foreground",
                  )}
                  aria-label="Show unreads only"
                  aria-pressed={view.unreadOnly}
                  title="Show unreads only"
                  onClick={() => setInboxView({ unreadOnly: !view.unreadOnly })}
                >
                  <Inbox className="size-4" aria-hidden="true" />
                  {view.unreadOnly && (
                    <span
                      className="absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-2 ring-background"
                      aria-hidden="true"
                    />
                  )}
                </Button>
                <InboxFilterMenu
                  open={filterOpen}
                  onOpenChange={setFilterOpen}
                  options={facets.options}
                  counts={facets.counts}
                  filters={view.filters}
                  onChange={setFilters}
                />
                <InboxDisplayMenu />
              </>
            }
          >
            <h1 className="font-medium">Inbox</h1>
            <InboxActionsMenu
              onMarkAllRead={() => void markAllNotificationsRead(workspace.id).catch(() => {})}
              onDeleteAll={() => {
                select(undefined);
                void deleteAllNotifications(workspace.id).catch(() => {});
              }}
              onDeleteRead={() => void deleteReadNotifications(workspace.id).catch(() => {})}
            />
          </PageHeader>
        </HeaderSlotProvider>
        {view.tabs && (
          <div role="tablist" aria-label="Inbox tabs" className="flex gap-1.5 px-4 pt-2.5 pb-2">
            {INBOX_TABS.map((t) => {
              const count = facets.tabUnread[t];
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={view.tab === t}
                  onClick={() => setInboxView({ tab: t })}
                  className={cn(
                    "flex h-7 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors",
                    view.tab === t
                      ? "bg-accent font-medium text-foreground"
                      : "border-transparent bg-subtle text-muted-foreground hover:text-foreground",
                  )}
                >
                  {TAB_LABELS[t]}
                  {count > 0 && view.tab !== t && <span className="tabular-nums">{count}</span>}
                </button>
              );
            })}
          </div>
        )}
        <InboxFilterBar filters={view.filters} options={facets.options} onChange={setFilters} />
        {invitations.length > 0 && <InboxInvitations invitations={invitations} />}
        {rows.length === 0 && invitations.length > 0 ? null : rows.length === 0 ? (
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
        ) : (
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
                    view.showPriority && issue && issue.priority > 0 ? (
                      <PriorityIcon level={issue.priority} className="size-3.5" />
                    ) : null
                  }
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
        className={cn("min-w-0 flex-1 flex-col", current ? "flex" : "hidden xl:flex")}
      >
        {current ? (
          // The embedded page's header carries the inbox controls, so the pane has one header row.
          <EmbeddedHeaderProvider
            value={{
              leading: (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-ml-1 size-7 text-muted-foreground xl:hidden"
                  aria-label="Back to inbox"
                  onClick={() => select(undefined)}
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                </Button>
              ),
              trailing: (
                <>
                  <SnoozeMenu
                    open={snoozeOpen}
                    onOpenChange={setSnoozeOpen}
                    disabled={false}
                    snoozed={Boolean(current.snoozedUntil)}
                    onSnooze={(until) => snooze(current, until)}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="hidden size-7 text-muted-foreground sm:inline-flex"
                    aria-label={current.unread ? "Mark as read" : "Mark as unread"}
                    title="Read or unread (U)"
                    onClick={() => toggleRead(current)}
                  >
                    <MailOpen className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="hidden size-7 text-muted-foreground sm:inline-flex"
                    aria-label="Delete notification"
                    title="Delete (Backspace)"
                    onClick={() => remove(current)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                  {/* Phones: read and delete fold into one menu so the title keeps its room. */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="size-7 text-muted-foreground sm:hidden"
                        aria-label="Notification actions"
                      >
                        <Ellipsis className="size-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">
                      <DropdownMenuItem
                        className="text-[13px]"
                        onSelect={() => toggleRead(current)}
                      >
                        <MailOpen aria-hidden="true" />
                        {current.unread ? "Mark as read" : "Mark as unread"}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-[13px]" onSelect={() => remove(current)}>
                        <Trash2 aria-hidden="true" /> Delete notification
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ),
            }}
          >
            <InboxDetail subject={current.subject} />
          </EmbeddedHeaderProvider>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-5 text-muted-foreground">
            <Inbox className="size-24 stroke-[1.1]" aria-hidden="true" />
            <p className="text-[14px]">No notification selected</p>
          </div>
        )}
      </section>
    </div>
  );
}
