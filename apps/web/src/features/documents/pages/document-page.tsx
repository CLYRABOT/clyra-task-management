/**
 * One document (DOC9): breadcrumbs, icon and title, byline, sub-pages, and the live body. The
 * URL is a title slug plus the id's short tail; a document shared by link that isn't synced yet
 * is resolved on the server, and opening it records the view that brings it into the replica.
 */
import {
  type DocumentPlace,
  documentSlugId,
  newId,
  type SyncedDocument,
  type SyncedTeam,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/react";
import { Link2, MessageSquare } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CustomReminderDialog,
  createDocument,
  deleteDocument,
  duplicateDocument,
  LazyDocumentBody,
  moveDocument,
  pinDocument,
  ReminderBadge,
  recordDocumentView,
  resolveDocumentLink,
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
import { MEDIA } from "#/shared/constants/breakpoints.ts";
import { useMediaQuery } from "#/shared/hooks/use-media-query.ts";
import { copyItem, copyText } from "#/shared/lib/clipboard.ts";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { setPreferences, usePreferences } from "#/shared/lib/theme.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DocumentByline } from "../components/byline.tsx";
import { type CommentDraft, CommentRail, removeAnchor } from "../components/comment-rail.tsx";
import { DocumentActionsMenu } from "../components/document-actions-menu.tsx";
import {
  AuthorLegend,
  ChildPages,
  DocumentBreadcrumbs,
  DocumentIcon,
  DocumentTitle,
  LinkPausedNotice,
  TemplateSuggestions,
} from "../components/document-parts.tsx";
import { SharePopover } from "../components/share-popover.tsx";
import { SubscribersMenu } from "../components/subscribers-menu.tsx";
import { VersionHistoryDialog } from "../components/version-history.tsx";
import { useBodyEmpty, useShownAuthors } from "../data/editor-hooks.ts";
import { canEditDocument } from "../model/access.ts";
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
  const reminderTarget = useMemo(
    () => ({ kind: "document" as const, documentId: doc.id }),
    [doc.id],
  );
  const [customReminder, setCustomReminder] = useState(false);
  const children = docs
    .filter((d) => d.parentId === doc.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const ancestors = ancestorsOf(doc, byId);
  const teamName = teams.find((t) => t.id === root.teamId)?.name;
  const { linkPaused, policyTeam } = useLinkPaused(root, teams);
  const userName = (id: string | null) => users.find((u) => u.id === id)?.name ?? "Someone";

  useEffect(() => recordDocumentView(workspace.id, doc.id), [workspace.id, doc.id]);

  // Inline comments (DOC17): the body editor, a thread being started, and whether the rail shows.
  const threadCount = useDocumentCommentThreads(doc.id).length;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Author names (DOC19): a personal preference, so it stays on across documents and devices.
  const showAuthors = usePreferences().documentAuthors;
  const toggleAuthors = () => setPreferences({ documentAuthors: !showAuthors });
  const authors = useShownAuthors(editor, showAuthors);
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [railPref, setRailPref] = useState<boolean | null>(null);
  const wide = useMediaQuery(MEDIA.xl, false);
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
  const bodyEmpty = useBodyEmpty(editor);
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
  const copy = (text: string, what: string) => void copyText(text, `Copied ${what}`);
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
    void copyItem(item, "Copied title as link");
  };
  const moveTo = (place: DocumentPlace) =>
    void run(moveDocument(workspace.id, doc.id, { parentId: null, place }), "Moved");
  const duplicate = () => {
    const id = duplicateDocument(workspace.id, doc.id);
    void navigate(documentPath(workspace.urlKey, { id, title: `${doc.title} (copy)` }));
  };
  const togglePin = () =>
    void run(pinned ? unpinDocument(workspace.id, doc.id) : pinDocument(workspace.id, doc.id));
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
        <DocumentBreadcrumbs
          workspaceKey={workspace.urlKey}
          root={root}
          teamName={teamName}
          ancestors={ancestors}
          title={doc.title}
        />
        <FavoriteButton target={favoriteTarget} />
        <DocumentActionsMenu
          workspaceId={workspace.id}
          doc={doc}
          docs={docs}
          canEdit={canEdit}
          canDelete={canEdit && (!!doc.parentId || isOwner)}
          canMoveToWorkspace={workspace.role !== "guest"}
          myTeams={myTeams}
          pinned={pinned}
          favorite={favorite !== undefined}
          favoriteTarget={favoriteTarget}
          reminderTarget={reminderTarget}
          showAuthors={showAuthors}
          linkUrl={url}
          onMoveTo={moveTo}
          onAddPage={addPage}
          onRename={() => setTimeout(() => titleRef.current?.focus(), 0)}
          onDuplicate={duplicate}
          onShare={() => setShareOpen(true)}
          onCopy={copy}
          onCopyTitleLink={copyTitleLink}
          onTogglePin={togglePin}
          onCustomReminder={() => setCustomReminder(true)}
          onShowHistory={() => setHistoryOpen(true)}
          onToggleAuthors={toggleAuthors}
          onDelete={remove}
        />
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
            {linkPaused && <LinkPausedNotice teamName={policyTeam?.name} />}
            <DocumentIcon
              icon={doc.icon}
              canEdit={canEdit}
              onPick={(icon) => void updateDocument(workspace.id, doc.id, { icon })}
            />
            <DocumentTitle
              inputRef={titleRef}
              value={title}
              onChange={setTitle}
              onSave={saveTitle}
              canEdit={canEdit}
              depth={doc.depth}
              onAddPage={addPage}
            />
            <DocumentByline doc={doc} ownerId={root.ownerId} users={users} />
            <ChildPages workspaceKey={workspace.urlKey} pages={children} />
            <div className="mt-6">
              <AuthorLegend show={showAuthors} authors={authors} nameOf={userName} />
              <LazyDocumentBody
                workspaceId={workspace.id}
                documentId={doc.id}
                fallback={null}
                onComment={startComment}
                onEditor={setEditor}
              />
              <TemplateSuggestions
                canEdit={canEdit}
                bodyEmpty={bodyEmpty}
                templates={templates}
                onApply={applyTemplate}
              />
            </div>
            {railOpen && !wide && rail(false)}
          </article>
          {railOpen && wide && <aside className="w-80 shrink-0 pt-10 pb-24">{rail(true)}</aside>}
        </div>
      </div>
    </div>
  );
}

/** The document's parents, outermost first. */
function ancestorsOf(doc: SyncedDocument, byId: Map<string, SyncedDocument>): SyncedDocument[] {
  const out: SyncedDocument[] = [];
  for (let at = doc.parentId ? byId.get(doc.parentId) : undefined; at; ) {
    out.unshift(at);
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return out;
}

/** A team that turned off link sharing (DOC12) makes this document's link stop working. */
function useLinkPaused(root: SyncedDocument, teams: SyncedTeam[]) {
  const rootIssue = useIssue(root.container === "issue" ? root.issueId : null);
  const policyTeam = teams.find(
    (t) => t.id === (root.container === "issue" ? rootIssue?.teamId : root.teamId),
  );
  const linkPaused =
    root.linkAccess !== "none" &&
    (root.container === "team" || root.container === "issue") &&
    policyTeam?.docLinkSharing === false;
  return { linkPaused, policyTeam };
}

const slugOf = (doc: SyncedDocument) => documentPath("", doc).params.slugId;
