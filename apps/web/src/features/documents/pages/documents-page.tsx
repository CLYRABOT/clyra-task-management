/**
 * The Documents page (DOC8): Recent, My documents, Shared with me and Workspace, with pinned
 * documents first, expandable pages, and a local filter over the synced rows.
 */
import type { DocumentContainer, SyncedDocument, SyncedTeam, SyncedUser } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { Ellipsis, FileText, ListFilter, Plus, SlidersHorizontal } from "lucide-react";
import { type ChangeEvent, type DragEvent, useMemo, useRef, useState } from "react";
import { dropIndex, orderAt } from "#/features/favorites/index.ts";
import {
  createDocument,
  moveDocumentPin,
  useDocumentMembers,
  useDocumentPins,
  useDocuments,
  useDocumentViews,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { setPreferences, usePreferences } from "#/shared/lib/theme.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DocumentRow } from "../components/document-row.tsx";
import { PinnedDocuments } from "../components/pinned-documents.tsx";
import { RecentlyDeletedDialog } from "../components/recently-deleted-dialog.tsx";
import { importMarkdownFiles } from "../data/markdown-transfer.ts";
import { documentPath } from "../model/link.ts";
import {
  ancestorTitles,
  buildTrees,
  DOCUMENT_TABS,
  type DocumentFilter,
  type DocumentTab,
  EMPTY_DOCUMENT_FILTER,
  type FilterKey,
  filterCount,
  filterTrees,
  flattenTrees,
  matchesFilter,
  recentDocuments,
  tabRoots,
  toggleFilter,
} from "../model/rows.ts";
import { documentsView, setDocumentsView, toggleExpanded } from "../store.ts";

const CONTAINER_LABELS: Record<DocumentContainer, string> = {
  personal: "Private",
  workspace: "Workspace",
  team: "Team",
  project: "Project",
  initiative: "Initiative",
  issue: "Issue",
};

const EMPTY: Record<DocumentTab, { title: string; body: string }> = {
  recent: { title: "No recent documents", body: "Documents you open show up here." },
  mine: {
    title: "No documents yet",
    body: "Write notes, specs and plans. Only you can see them until you share them.",
  },
  shared: {
    title: "Nothing shared with you",
    body: "Documents others share with you show up here.",
  },
  workspace: {
    title: "No workspace documents",
    body: "Documents everyone in the workspace can read and edit.",
  },
};

export function DocumentsPage({ tab }: { tab: DocumentTab }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const docs = useDocuments(workspace.id);
  const members = useDocumentMembers(workspace.id);
  const views = useDocumentViews(workspace.id);
  const pins = useDocumentPins(workspace.id);
  const users = useUsers(workspace.id);
  const teams = useTeams(workspace.id);
  const view = useSelector(documentsView, (s) => s);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);

  const onImport = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    const done = importMarkdownFiles(workspace.id, files).then((r) => {
      void navigate({
        to: "/$workspace/documents",
        params: { workspace: workspace.urlKey },
        search: { tab: "mine" },
      });
      return r;
    });
    toast.promise(done, {
      loading: "Importing…",
      success: (r) => ({
        message: `Imported ${r.count} ${r.count === 1 ? "page" : "pages"} to My documents`,
        description:
          [
            r.movedUp.length > 0 &&
              `Moved up to fit five levels: ${r.movedUp.slice(0, 5).join(", ")}${r.movedUp.length > 5 ? "…" : ""}`,
            r.skippedImages > 0 &&
              `${r.skippedImages} ${r.skippedImages === 1 ? "image" : "images"} couldn't be uploaded`,
          ]
            .filter(Boolean)
            .join(". ") || undefined,
      }),
      error: (err: unknown) => (err instanceof Error ? err.message : "Import failed"),
    });
  };
  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const ctx = useMemo(
    () => ({ viewerId: me.user.id, docs, members, views, showViewed: view.showViewed }),
    [me.user.id, docs, members, views, view.showViewed],
  );
  const { rows, pinned, total } = useMemo(() => {
    if (tab === "recent") {
      const recent = recentDocuments(ctx);
      const shown = recent.filter((d) => matchesFilter(d, view.filter));
      return {
        rows: shown.map((doc) => ({
          doc,
          depth: 0,
          hasChildren: false,
          expanded: false,
          matches: true,
        })),
        pinned: [] as SyncedDocument[],
        total: recent.length,
      };
    }
    const roots = tabRoots(tab, ctx);
    const trees = filterTrees(
      buildTrees(roots, docs),
      (d) => matchesFilter(d, view.filter),
      view.showNonMatchingParents,
    );
    const inTab = new Set(roots.map((r) => r.id));
    const pinnedDocs = pins
      .map((p) => docs.find((d) => d.id === p.documentId))
      .filter(
        (d): d is SyncedDocument => !!d && inTab.has(d.rootId) && matchesFilter(d, view.filter),
      );
    return { rows: flattenTrees(trees, view.expanded), pinned: pinnedDocs, total: roots.length };
  }, [tab, ctx, docs, pins, view]);
  const pinnedIds = new Set(pins.map((p) => p.documentId));
  // Recent shows every pin as a card, whatever the filter.
  const allPinned = pins
    .map((p) => docs.find((d) => d.id === p.documentId))
    .filter((d): d is SyncedDocument => !!d && !d.deletedAt);
  const hintDismissed = usePreferences().documentPinsHintDismissed;
  const [dragged, setDragged] = useState<string | null>(null);
  // Pins reorder by dragging; the dropped pin takes an order between its new neighbours.
  const pinDrag = (documentId: string, axis: "x" | "y" = "y") => {
    const pin = pins.find((p) => p.documentId === documentId);
    if (!pin) return undefined;
    return {
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        setDragged(pin.id);
      },
      onDragOver: (e: DragEvent) => {
        if (dragged) e.preventDefault();
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        if (!dragged || dragged === pin.id) return;
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const after =
          axis === "x"
            ? e.clientX > box.left + box.width / 2
            : e.clientY > box.top + box.height / 2;
        const rest = pins.filter((p) => p.id !== dragged);
        const sortOrder = orderAt(rest, dropIndex(pins, dragged, pin.id, after));
        setDragged(null);
        void moveDocumentPin(workspace.id, dragged, sortOrder);
      },
    };
  };

  const create = () => {
    const place =
      tab === "workspace"
        ? { container: "workspace" as const }
        : { container: "personal" as const };
    const { id } = createDocument(workspace.id, { place });
    void navigate(documentPath(workspace.urlKey, { id, title: "" }));
  };
  useShortcut(
    { id: "documents.new", keys: "C", label: "New document", group: "Documents" },
    create,
  );

  const [filterOpen, setFilterOpen] = useState(false);
  useShortcut({ id: "documents.filter", keys: "F", label: "Filter", group: "Documents" }, () =>
    setFilterOpen(true),
  );

  const pathOf = (d: SyncedDocument) => (tab === "recent" ? ancestorTitles(d, docs) : []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <Button variant="ghost" size="xs" className="h-7 gap-1.5" onClick={create}>
            <Plus className="size-3.5" aria-hidden="true" />
            New document
          </Button>
        }
      >
        <h1 className="font-medium">Documents</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground"
              aria-label="Documents options"
            >
              <Ellipsis className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => importInput.current?.click()}>
              Import Markdown…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDeletedOpen(true)}>
              View recently deleted documents
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>

      <div className="flex shrink-0 items-center gap-2 px-3 py-2 md:px-4">
        <nav aria-label="Document views" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {DOCUMENT_TABS.map((t) => (
            <Link
              key={t.id}
              to="/$workspace/documents"
              params={{ workspace: workspace.urlKey }}
              search={{ tab: t.id }}
              aria-current={t.id === tab ? "page" : undefined}
              className={cn(
                "inline-flex h-7 shrink-0 items-center rounded-full border border-transparent px-3 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                t.id === tab && "border-border bg-accent text-foreground",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <DocumentsFilterMenu
          filter={view.filter}
          teams={teams}
          users={users}
          open={filterOpen}
          onOpenChange={setFilterOpen}
        />
        <DisplayOptionsMenu
          showViewed={view.showViewed}
          showNonMatchingParents={view.showNonMatchingParents}
        />
      </div>

      {rows.length === 0 && pinned.length === 0 ? (
        <DocumentsEmpty
          filtered={total > 0}
          empty={EMPTY[tab]}
          canCreate={tab !== "recent" && tab !== "shared"}
          onCreate={create}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "recent" && (
            <PinnedDocuments
              workspaceId={workspace.id}
              workspaceKey={workspace.urlKey}
              docs={docs}
              pinned={allPinned}
              usersById={usersById}
              drag={(id) => pinDrag(id, "x")}
              onDismissHint={
                hintDismissed
                  ? undefined
                  : () => setPreferences({ documentPinsHintDismissed: true })
              }
            />
          )}
          {pinned.length > 0 && (
            <section aria-label="Pinned documents">
              <h2 className="px-4 pt-3 pb-1 text-[12px] font-medium text-muted-foreground">
                Pinned
              </h2>
              <ul>
                {pinned.map((doc) => (
                  <DocumentRow
                    key={`pin-${doc.id}`}
                    doc={doc}
                    path={ancestorTitles(doc, docs)}
                    owner={usersById.get(doc.ownerId)}
                    workspaceKey={workspace.urlKey}
                    pinned
                    drag={pinDrag(doc.id)}
                  />
                ))}
              </ul>
            </section>
          )}
          <ul aria-label="Documents">
            {rows.map((r) => (
              <DocumentRow
                key={r.doc.id}
                doc={r.doc}
                depth={r.depth}
                path={pathOf(r.doc)}
                owner={usersById.get(r.doc.ownerId)}
                workspaceKey={workspace.urlKey}
                pinned={pinnedIds.has(r.doc.id)}
                hasChildren={r.hasChildren}
                expanded={r.expanded}
                dimmed={!r.matches}
                onToggle={() => toggleExpanded(r.doc.id)}
              />
            ))}
          </ul>
        </div>
      )}
      <input
        ref={importInput}
        type="file"
        multiple
        accept=".md,.markdown,.zip,text/markdown,application/zip"
        aria-label="Import Markdown files"
        className="hidden"
        onChange={onImport}
      />
      <RecentlyDeletedDialog
        workspaceId={workspace.id}
        open={deletedOpen}
        onOpenChange={setDeletedOpen}
      />
    </div>
  );
}

function DocumentsFilterMenu({
  filter,
  teams,
  users,
  open,
  onOpenChange,
}: {
  filter: DocumentFilter;
  teams: SyncedTeam[];
  users: SyncedUser[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const count = filterCount(filter);
  const setFilter = (key: FilterKey, value: string) =>
    setDocumentsView({ filter: toggleFilter(filter, key, value) });
  const filterOptions: { key: FilterKey; label: string; items: { id: string; label: string }[] }[] =
    [
      { key: "teamIds", label: "Team", items: teams.map((t) => ({ id: t.id, label: t.name })) },
      {
        key: "creatorIds",
        label: "Creator",
        items: users.map((u) => ({ id: u.id, label: u.name })),
      },
      { key: "ownerIds", label: "Owner", items: users.map((u) => ({ id: u.id, label: u.name })) },
      {
        key: "containers",
        label: "Visibility",
        items: Object.entries(CONTAINER_LABELS).map(([id, label]) => ({ id, label })),
      },
    ];
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={count ? `Filter (${count} active)` : "Filter"}
          className={cn(
            "h-7 gap-1.5 rounded-full px-2 text-muted-foreground",
            count > 0 && "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15",
          )}
        >
          <ListFilter className="size-3.5" aria-hidden="true" />
          {count > 0 && <span className="text-[12px] tabular-nums">{count}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {filterOptions.map((o) => (
          <DropdownMenuSub key={o.key}>
            <DropdownMenuSubTrigger>{o.label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
              {o.items.length === 0 && (
                <DropdownMenuLabel className="font-normal text-muted-foreground">
                  Nothing to filter by
                </DropdownMenuLabel>
              )}
              {o.items.map((item) => (
                <DropdownMenuCheckboxItem
                  key={item.id}
                  checked={(filter[o.key] as ReadonlySet<string>).has(item.id)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={() => setFilter(o.key, item.id)}
                >
                  {item.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
        {count > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDocumentsView({ filter: EMPTY_DOCUMENT_FILTER })}>
              Clear filters
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DisplayOptionsMenu({
  showViewed,
  showNonMatchingParents,
}: {
  showViewed: boolean;
  showNonMatchingParents: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label="Display options"
          className="h-7 gap-1.5 rounded-full px-2 text-muted-foreground"
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuCheckboxItem
          checked={showViewed}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(v) => setDocumentsView({ showViewed: v === true })}
        >
          Show viewed documents
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={showNonMatchingParents}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(v) => setDocumentsView({ showNonMatchingParents: v === true })}
        >
          Show non-matching parent documents
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Nothing to list: either the filter hides everything, or the tab is empty. */
function DocumentsEmpty({
  filtered,
  empty,
  canCreate,
  onCreate,
}: {
  filtered: boolean;
  empty: { title: string; body: string };
  canCreate: boolean;
  onCreate: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 pb-16 text-center">
      <FileText className="size-8 text-muted-foreground" aria-hidden="true" />
      <div>
        <p className="font-medium">{filtered ? "No matching documents" : empty.title}</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          {filtered ? "Try a different filter." : empty.body}
        </p>
      </div>
      {filtered ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setDocumentsView({ filter: EMPTY_DOCUMENT_FILTER })}
        >
          Clear filters
        </Button>
      ) : (
        canCreate && (
          <Button size="sm" onClick={onCreate}>
            New document
          </Button>
        )
      )}
    </div>
  );
}
