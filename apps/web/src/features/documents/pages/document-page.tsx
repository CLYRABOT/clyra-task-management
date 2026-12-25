/**
 * One document (DOC9): breadcrumbs, icon and title, byline, sub-pages, and the live body. The
 * URL is a title slug plus the id's short tail; a document shared by link that isn't synced yet
 * is resolved on the server, and opening it records the view that brings it into the replica.
 */
import { type DocumentPlace, documentSlugId, newId, type SyncedDocument } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/react";
import {
  ChevronRight,
  Clipboard,
  CopyPlus,
  Download,
  Ellipsis,
  FileClock,
  FilePlus2,
  FileText,
  Heading,
  Link2,
  MessageSquare,
  Move,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Star,
  Trash2,
  UserPen,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  authorColor,
  CustomReminderDialog,
  createDocument,
  deleteDocument,
  duplicateDocument,
  EmojiPicker,
  fetchDocumentMarkdown,
  LazyDocumentBody,
  moveDocument,
  pinDocument,
  ReminderBadge,
  RemindMeMenuItems,
  recordDocumentView,
  resolveDocumentLink,
  setShowAuthors,
  shownAuthors,
  toggleFavorite,
  unpinDocument,
  updateDocument,
  useDocumentCommentThreads,
  useDocumentMembers,
  useDocumentPins,
  useDocuments,
  useDocumentTemplates,
  useDocumentViews,
  useFavoriteFor,
  useIssue,
  useMyTeams,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { setPreferences, usePreferences } from "#/shared/lib/theme.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DocumentByline } from "../components/byline.tsx";
import {
  type CommentDraft,
  CommentRail,
  removeAnchor,
  useWideLayout,
} from "../components/comment-rail.tsx";
import { SharePopover } from "../components/share-popover.tsx";
import { SubscribersMenu } from "../components/subscribers-menu.tsx";
import { VersionHistoryDialog } from "../components/version-history.tsx";
import { exportDocumentMarkdown } from "../data/markdown-transfer.ts";
import { canEditDocument, containerLabel } from "../model/access.ts";
import { documentPath } from "../model/link.ts";
import { PublicDocumentView } from "./public-document-page.tsx";

const short = (id: string) => id.replace(/-/g, "");

export function DocumentPage({ slugId }: { slugId: string }) {
  const workspace = useCurrentWorkspace();
  const docs = useDocuments(workspace.id);
  const tail = documentSlugId(slugId);
  const doc = docs.find((d) => short(d.id).endsWith(tail));
  // Not in the replica: ask the server, and open it by link when that's how it's reachable.
  const resolved = useQuery({
    queryKey: ["documents", workspace.id, "resolve", tail],
    queryFn: () => resolveDocumentLink(workspace.id, tail),
    enabled: !doc,
    retry: false,
  });
  useEffect(() => {
    if (!doc && resolved.data?.viaLink) recordDocumentView(workspace.id, resolved.data.id, true);
  }, [doc, resolved.data, workspace.id]);

  if (!doc) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <h1 className="font-medium">Document</h1>
        </PageHeader>
        {resolved.isError ? (
          // Not theirs to open, but it may be published: show what anyone with the link sees.
          <PublicDocumentView
            workspaceKey={workspace.urlKey}
            slugId={slugId}
            chrome={false}
            fallback={
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
                This document doesn't exist or you don't have access to it.
              </div>
            }
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
            Loading…
          </div>
        )}
      </div>
    );
  }
  return <DocumentView key={doc.id} doc={doc} docs={docs} />;
}

function DocumentView({ doc, docs }: { doc: SyncedDocument; docs: SyncedDocument[] }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const users = useUsers(workspace.id);
  const teams = useTeams(workspace.id);
  const myTeams = useMyTeams(workspace.id, me.user.id);
  const members = useDocumentMembers(workspace.id);
  const views = useDocumentViews(workspace.id);
  const pins = useDocumentPins(workspace.id);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const root = byId.get(doc.rootId) ?? doc;
  const canEdit = canEditDocument({
    doc,
    root,
    viewerId: me.user.id,
    role: workspace.role,
    members,
    views,
    docs,
  });
  const isOwner = root.ownerId === me.user.id;
  const favoriteTarget = useMemo(
    () => ({ kind: "document" as const, documentId: doc.id }),
    [doc.id],
  );
  const pinned = pins.some((p) => p.documentId === doc.id);
  const favorite = useFavoriteFor(workspace.id, favoriteTarget);
  const [shareOpen, setShareOpen] = useState(false);
  // Share… and Custom reminder open once the menu has closed: the menu hands focus back to its
  // trigger on close, which would count as a click outside and shut a popover again.
  const afterMenu = useRef<"share" | "remind" | null>(null);
  const reminderTarget = useMemo(
    () => ({ kind: "document" as const, documentId: doc.id }),
    [doc.id],
  );
  const [customReminder, setCustomReminder] = useState(false);
  const children = docs
    .filter((d) => d.parentId === doc.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const ancestors: SyncedDocument[] = [];
  for (let at = doc.parentId ? byId.get(doc.parentId) : undefined; at; ) {
    ancestors.unshift(at);
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  const teamName = teams.find((t) => t.id === root.teamId)?.name;
  // A team that turned off link sharing (DOC12) makes this document's link stop working.
  const rootIssue = useIssue(root.container === "issue" ? root.issueId : null);
  const policyTeam = teams.find(
    (t) => t.id === (root.container === "issue" ? rootIssue?.teamId : root.teamId),
  );
  const linkPaused =
    root.linkAccess !== "none" &&
    (root.container === "team" || root.container === "issue") &&
    policyTeam?.docLinkSharing === false;
  const userName = (id: string | null) => users.find((u) => u.id === id)?.name ?? "Someone";

  useEffect(() => recordDocumentView(workspace.id, doc.id), [workspace.id, doc.id]);

  // Inline comments (DOC17): the body editor, a thread being started, and whether the rail shows.
  const threadCount = useDocumentCommentThreads(doc.id).length;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Author names (DOC19): a personal preference, so it stays on across documents and devices.
  const showAuthors = usePreferences().documentAuthors;
  const toggleAuthors = () => setPreferences({ documentAuthors: !showAuthors });
  const [authors, setAuthors] = useState<string[]>([]);
  useEffect(() => {
    if (!editor) return;
    setShowAuthors(editor, showAuthors);
    const read = () =>
      setAuthors((was) => {
        const now = shownAuthors(editor);
        return now.join() === was.join() ? was : now;
      });
    read();
    editor.on("transaction", read);
    return () => {
      editor.off("transaction", read);
    };
  }, [editor, showAuthors]);
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [railPref, setRailPref] = useState<boolean | null>(null);
  const wide = useWideLayout();
  const railOpen = draft !== null || (railPref ?? threadCount > 0);
  const startComment = () => {
    if (!editor || editor.state.selection.empty) return;
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, " ").trim().slice(0, 500);
    if (!text) return;
    if (draft) removeAnchor(editor, draft.id);
    const id = newId();
    // Anchored now so it moves with edits while the comment is written; cancel takes it out.
    editor.chain().setMark("commentThread", { threadId: id }).run();
    setDraft({ id, text });
  };
  // An empty body offers the viewer's templates (DOC16): the workspace's and their teams'.
  const templates = useDocumentTemplates(
    workspace.id,
    myTeams.map((t) => t.id),
  );
  const [bodyEmpty, setBodyEmpty] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const check = () => setBodyEmpty(!editor.isDestroyed && editor.isEmpty);
    check();
    editor.on("update", check);
    return () => {
      editor.off("update", check);
    };
  }, [editor]);
  const applyTemplate = (t: (typeof templates)[number]) => {
    if (!editor?.isEmpty) return;
    editor.commands.setContent(t.body);
    if (!doc.icon && t.icon) void updateDocument(workspace.id, doc.id, { icon: t.icon });
  };
  const draftDone = (saved: boolean) => {
    if (!saved && editor && draft) removeAnchor(editor, draft.id);
    setDraft(null);
  };
  const rail = (margin: boolean) => (
    <CommentRail
      workspaceId={workspace.id}
      documentId={doc.id}
      viewerId={me.user.id}
      editor={editor}
      draft={draft}
      onDraftDone={draftDone}
      margin={margin}
    />
  );

  const [title, setTitle] = useState(doc.title);
  useEffect(() => setTitle(doc.title), [doc.title]);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const saveTitle = () => {
    const next = title.trim();
    if (next !== doc.title) void updateDocument(workspace.id, doc.id, { title: next });
  };

  const run = (p: Promise<unknown>, ok?: string) =>
    p.then(
      () => ok && toast.success(ok),
      (e: unknown) => toast.error(e instanceof Error ? e.message : "Something went wrong"),
    );
  const addPage = () => {
    if (doc.depth >= 5) {
      toast.error("Documents nest at most 5 levels deep");
      return;
    }
    const { id, done } = createDocument(workspace.id, { parentId: doc.id });
    void run(done);
    void navigate(documentPath(workspace.urlKey, { id, title: "" }));
  };
  const url = () => `${window.location.origin}/${workspace.urlKey}/document/${slugOf(doc)}`;
  const copy = (text: string, what: string) =>
    void navigator.clipboard.writeText(text).then(() => toast.success(`Copied ${what}`));
  // Rich text pastes as a link named by the title; plain text as "Title URL".
  const copyTitleLink = () => {
    const title = doc.title || "Untitled";
    const a = document.createElement("a");
    a.href = url();
    a.textContent = title;
    const item = new ClipboardItem({
      "text/html": new Blob([a.outerHTML], { type: "text/html" }),
      "text/plain": new Blob([`${title} ${url()}`], { type: "text/plain" }),
    });
    void navigator.clipboard.write([item]).then(() => toast.success("Copied title as link"));
  };
  const moveTo = (place: DocumentPlace) =>
    void run(moveDocument(workspace.id, doc.id, { parentId: null, place }), "Moved");
  const remove = () => {
    const parent = doc.parentId ? byId.get(doc.parentId) : undefined;
    void run(deleteDocument(workspace.id, doc.id), "Document deleted");
    void navigate(
      parent
        ? documentPath(workspace.urlKey, parent)
        : { to: "/$workspace/documents", params: { workspace: workspace.urlKey } },
    );
  };

  useShortcut(
    { id: "document.authors", keys: "Shift+A", label: "Show author names", group: "Document" },
    toggleAuthors,
  );
  useShortcut(
    { id: "document.rename", keys: "Shift+R", label: "Rename", group: "Document" },
    () => titleRef.current?.focus(),
    canEdit,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <div className="flex items-center gap-1">
            <ReminderBadge
              workspaceId={workspace.id}
              target={reminderTarget}
              onCustom={() => setCustomReminder(true)}
            />
            <SharePopover
              workspaceId={workspace.id}
              workspaceKey={workspace.urlKey}
              workspaceName={workspace.name}
              doc={doc}
              root={root}
              viewerId={me.user.id}
              viewerRole={workspace.role}
              canEdit={canEdit}
              users={users}
              teams={teams}
              myTeams={myTeams}
              onCopyLink={() => copy(url(), "link")}
              open={shareOpen}
              onOpenChange={setShareOpen}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground"
              aria-label="Copy link"
              onClick={() => copy(url(), "link")}
            >
              <Link2 className="size-4" aria-hidden="true" />
            </Button>
            <SubscribersMenu
              workspaceId={workspace.id}
              documentId={doc.id}
              viewerId={me.user.id}
              users={users}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                "size-7 text-muted-foreground",
                railOpen && "bg-accent text-foreground",
              )}
              aria-label="Comments"
              aria-pressed={railOpen}
              onClick={() => setRailPref(!railOpen)}
            >
              <MessageSquare className="size-4" aria-hidden="true" />
            </Button>
          </div>
        }
      >
        <nav aria-label="Breadcrumbs" className="flex min-w-0 items-center gap-1 text-[13px]">
          <Link
            to="/$workspace/documents"
            params={{ workspace: workspace.urlKey }}
            search={{ tab: root.container === "workspace" ? "workspace" : "mine" }}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {containerLabel(root, teamName)}
          </Link>
          {ancestors.map((a) => (
            <span key={a.id} className="flex min-w-0 items-center gap-1">
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Link
                {...documentPath(workspace.urlKey, a)}
                className="truncate text-muted-foreground hover:text-foreground"
              >
                {a.title || "Untitled"}
              </Link>
            </span>
          ))}
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h1 className="truncate font-medium">{doc.title || "Untitled"}</h1>
        </nav>
        <FavoriteButton target={favoriteTarget} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 shrink-0 text-muted-foreground"
              aria-label="Document actions"
            >
              <Ellipsis className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-64"
            onCloseAutoFocus={(e) => {
              const next = afterMenu.current;
              if (!next) return;
              afterMenu.current = null;
              e.preventDefault();
              if (next === "share") setShareOpen(true);
              else setCustomReminder(true);
            }}
          >
            {canEdit && (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Move aria-hidden="true" />
                    Move to
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onSelect={() => moveTo({ container: "personal" })}>
                      My documents
                    </DropdownMenuItem>
                    {workspace.role !== "guest" && (
                      <DropdownMenuItem onSelect={() => moveTo({ container: "workspace" })}>
                        Workspace
                      </DropdownMenuItem>
                    )}
                    {myTeams.length > 0 && <DropdownMenuSeparator />}
                    {myTeams.map((t) => (
                      <DropdownMenuItem
                        key={t.id}
                        onSelect={() => moveTo({ container: "team", teamId: t.id })}
                      >
                        {t.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={addPage}>
                  <FilePlus2 aria-hidden="true" />
                  Add document page
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setTimeout(() => titleRef.current?.focus(), 0)}>
                  <Pencil aria-hidden="true" />
                  Rename…
                  <DropdownMenuShortcut>⇧R</DropdownMenuShortcut>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem
              onSelect={() => {
                const id = duplicateDocument(workspace.id, doc.id);
                void navigate(documentPath(workspace.urlKey, { id, title: `${doc.title} (copy)` }));
              }}
            >
              <CopyPlus aria-hidden="true" />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                afterMenu.current = "share";
              }}
            >
              <UserPlus aria-hidden="true" />
              Share…
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Clipboard aria-hidden="true" />
                Copy
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">
                <DropdownMenuItem onSelect={() => copy(url(), "link")}>
                  <Link2 aria-hidden="true" />
                  Link
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => copy(doc.title || "Untitled", "title")}>
                  <Heading aria-hidden="true" />
                  Title
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={copyTitleLink}>
                  <FileText aria-hidden="true" />
                  Title as link
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    void fetchDocumentMarkdown(workspace.id, doc.id).then(
                      (md) => copy(`# ${doc.title || "Untitled"}\n\n${md}`, "as Markdown"),
                      () => toast.error("Couldn't copy the document"),
                    )
                  }
                >
                  <FileText aria-hidden="true" />
                  As Markdown
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                void run(
                  pinned ? unpinDocument(workspace.id, doc.id) : pinDocument(workspace.id, doc.id),
                )
              }
            >
              {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
              {pinned ? "Unpin from your Documents page" : "Pin to your Documents page"}
            </DropdownMenuItem>
            <DropdownMenuItem
              // Rejections are toasted by the sync engine.
              onSelect={() => void toggleFavorite(workspace.id, favoriteTarget).catch(() => {})}
            >
              <Star
                aria-hidden="true"
                className={cn(favorite && "fill-amber-400 text-amber-400")}
              />
              {favorite ? "Unfavorite" : "Favorite"}
              <DropdownMenuShortcut>Alt F</DropdownMenuShortcut>
            </DropdownMenuItem>
            <RemindMeMenuItems
              workspaceId={workspace.id}
              target={reminderTarget}
              onCustom={() => {
                afterMenu.current = "remind";
              }}
            />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setHistoryOpen(true)}>
              <FileClock aria-hidden="true" />
              Show document history
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleAuthors}>
              <UserPen aria-hidden="true" />
              {showAuthors ? "Hide author names" : "Show author names"}
              <DropdownMenuShortcut>⇧A</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Download aria-hidden="true" />
                Download
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  onSelect={() =>
                    void exportDocumentMarkdown(workspace.id, doc.id, docs).catch(() =>
                      toast.error("Couldn't export the document"),
                    )
                  }
                >
                  Markdown
                </DropdownMenuItem>
                {/* Printing lets the browser save a PDF; the print stylesheet keeps only the page. */}
                <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 0)}>
                  PDF
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {canEdit && (doc.parentId || isOwner) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={remove}>
                  <Trash2 aria-hidden="true" />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>
      {customReminder && (
        <CustomReminderDialog
          open
          onOpenChange={setCustomReminder}
          workspaceId={workspace.id}
          target={reminderTarget}
        />
      )}
      <VersionHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        workspaceId={workspace.id}
        documentId={doc.id}
        editor={editor}
        canEdit={canEdit}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full justify-center gap-10 px-6">
          <article data-print-root className="w-full max-w-3xl min-w-0 pt-10 pb-24">
            {linkPaused && (
              <p
                role="status"
                className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300"
              >
                {policyTeam?.name} has turned off sharing documents by link. People outside the team
                can't open this document from its link until it's turned back on.
              </p>
            )}
            {canEdit ? (
              <EmojiPicker
                label="Document icon"
                onPick={(e) => void updateDocument(workspace.id, doc.id, { icon: e.emoji ?? null })}
              >
                <button
                  type="button"
                  aria-label={doc.icon ? "Change icon" : "Add icon"}
                  className="mb-2 flex size-10 items-center justify-center rounded-md text-3xl hover:bg-accent"
                >
                  {doc.icon ?? (
                    <FileText className="size-7 text-muted-foreground" aria-hidden="true" />
                  )}
                </button>
              </EmojiPicker>
            ) : (
              <div
                className="mb-2 flex size-10 items-center justify-center text-3xl"
                aria-hidden="true"
              >
                {doc.icon ?? <FileText className="size-7 text-muted-foreground" />}
              </div>
            )}
            <div className="flex items-start gap-2">
              <textarea
                ref={titleRef}
                aria-label="Document title"
                rows={1}
                value={title}
                readOnly={!canEdit}
                placeholder="Untitled"
                onChange={(e) => setTitle(e.target.value.replace(/\n/g, ""))}
                onBlur={saveTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                className="field-sizing-content min-w-0 flex-1 resize-none bg-transparent text-3xl font-semibold outline-none placeholder:text-muted-foreground/50"
              />
              {canEdit && doc.depth < 5 && (
                <Button variant="ghost" size="xs" className="mt-2 gap-1" onClick={addPage}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add page
                </Button>
              )}
            </div>
            <DocumentByline doc={doc} ownerId={root.ownerId} users={users} />
            {children.length > 0 && (
              <ul aria-label="Pages" className="mt-4 space-y-0.5 border-l pl-3">
                {children.map((c) => (
                  <li key={c.id}>
                    <Link
                      {...documentPath(workspace.urlKey, c)}
                      className="flex items-center gap-2 rounded px-1 py-0.5 text-[13px] hover:bg-accent"
                    >
                      <span className="flex size-4 items-center justify-center" aria-hidden="true">
                        {c.icon ?? <FileText className="size-3.5 text-muted-foreground" />}
                      </span>
                      {c.title || "Untitled"}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-6">
              {showAuthors && authors.length > 0 && (
                <ul
                  aria-label="Authors"
                  className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
                >
                  {authors.map((id) => (
                    <li key={id} className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: authorColor(id) }}
                      />
                      {userName(id)}
                    </li>
                  ))}
                </ul>
              )}
              <LazyDocumentBody
                workspaceId={workspace.id}
                documentId={doc.id}
                fallback={null}
                onComment={startComment}
                onEditor={setEditor}
              />
              {canEdit && bodyEmpty && templates.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[13px]">
                  <span className="text-muted-foreground">Start from a template:</span>
                  {templates.slice(0, 6).map((t) => (
                    <Button
                      key={t.id}
                      variant="outline"
                      size="xs"
                      className="gap-1.5"
                      onClick={() => applyTemplate(t)}
                    >
                      {t.icon ? (
                        <span aria-hidden="true">{t.icon}</span>
                      ) : (
                        <FileText aria-hidden="true" />
                      )}
                      {t.name}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            {railOpen && !wide && rail(false)}
          </article>
          {railOpen && wide && <aside className="w-80 shrink-0 pt-10 pb-24">{rail(true)}</aside>}
        </div>
      </div>
    </div>
  );
}

const slugOf = (doc: SyncedDocument) => documentPath("", doc).params.slugId;
