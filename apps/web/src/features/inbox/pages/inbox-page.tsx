/**
 * The inbox: notifications grouped per issue, project or initiative on the left, split into
 * Priority and Other tabs, the selected one on the right (below xl, one or the other). Opening a
 * row marks it read. Keys: J/K or the arrows to move, U read/unread, Alt+U all read, Backspace
 * delete, Shift+Backspace delete read, H snooze, F filter.
 */
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { Inbox } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InboxInvitations } from "#/features/invitations/index.ts";
import {
  deleteAllNotifications,
  deleteNotifications,
  deleteReadNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
  snoozeNotifications,
  useDocuments,
  useInitiatives,
  useIssueLookups,
  useIssues,
  useMyTeams,
  useNotifications,
  useProjects,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useNow } from "#/shared/hooks/use-now.ts";
import { HeaderSlotProvider } from "#/shared/lib/header-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { InboxActionsMenu } from "../components/inbox-actions-menu.tsx";
import { InboxDetailPane } from "../components/inbox-detail-pane.tsx";
import { InboxDisplayMenu } from "../components/inbox-display-menu.tsx";
import { InboxFilterBar } from "../components/inbox-filter-bar.tsx";
import { InboxFilterMenu } from "../components/inbox-filter-menu.tsx";
import { InboxEmpty, InboxList } from "../components/inbox-list.tsx";
import { useInboxFacets } from "../components/use-inbox-facets.tsx";
import { useInboxKeys } from "../components/use-inbox-keys.ts";
import { hasFilters, INBOX_TABS, type InboxFilters } from "../model/filters.ts";
import { buildInboxRows, type InboxSubject, type InboxRow as Row } from "../model/rows.ts";
import { setInboxView, useInboxView } from "../store.ts";

const TAB_LABELS = { priority: "Priority", other: "Other" } as const;
const setFilters = (filters: InboxFilters) => setInboxView({ filters });

export function InboxPage({ selected }: { selected?: string | undefined }) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const view = useInboxView();
  const me = useMe();
  const invitations = me.pendingInvitations;
  const myTeams = useMyTeams(workspace.id, me.user.id);
  // Every minute, so snoozed notifications come back on time.
  const now = useNow();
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

  useInboxKeys(workspace.id, listPane, {
    rows,
    current,
    select,
    remove,
    toggleRead,
    openSnooze: () => setSnoozeOpen(true),
    openFilter: () => setFilterOpen(true),
  });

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
          <InboxEmpty narrowed={narrowed} tab={tab} />
        ) : (
          <InboxList
            rows={rows}
            current={current}
            onSelect={select}
            lookups={lookups}
            issueById={issueById}
            projects={projects}
            initiatives={initiatives}
            documents={documents}
            showStatus={view.showStatus}
            showPriority={view.showPriority}
            now={now}
          />
        )}
      </section>
      <InboxDetailPane
        current={current}
        snoozeOpen={snoozeOpen}
        onSnoozeOpenChange={setSnoozeOpen}
        onBack={() => select(undefined)}
        onSnooze={snooze}
        onToggleRead={toggleRead}
        onRemove={remove}
      />
    </div>
  );
}
