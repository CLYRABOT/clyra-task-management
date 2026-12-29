/** The document's ⋯ menu (DOC9): move, pages, rename, copy, pin, favorite, remind, history. */
import type { DocumentPlace, SyncedDocument, SyncedTeam } from "@clyra/domain";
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
import {
  Clipboard,
  CopyPlus,
  Download,
  Ellipsis,
  FileClock,
  FilePlus2,
  FileText,
  Heading,
  Link2,
  Move,
  Pencil,
  Pin,
  PinOff,
  Star,
  Trash2,
  UserPen,
  UserPlus,
} from "lucide-react";
import { useRef } from "react";
import {
  fetchDocumentMarkdown,
  RemindMeMenuItems,
  toggleFavorite,
} from "#/features/issues/index.ts";
import { exportDocumentMarkdown } from "../data/markdown-transfer.ts";

type Target = { kind: "document"; documentId: string };

export function DocumentActionsMenu({
  workspaceId,
  doc,
  docs,
  canEdit,
  canDelete,
  canMoveToWorkspace,
  myTeams,
  pinned,
  favorite,
  favoriteTarget,
  reminderTarget,
  showAuthors,
  linkUrl,
  onMoveTo,
  onAddPage,
  onRename,
  onDuplicate,
  onShare,
  onCopy,
  onCopyTitleLink,
  onTogglePin,
  onCustomReminder,
  onShowHistory,
  onToggleAuthors,
  onDelete,
}: {
  workspaceId: string;
  doc: SyncedDocument;
  docs: SyncedDocument[];
  canEdit: boolean;
  canDelete: boolean;
  canMoveToWorkspace: boolean;
  myTeams: SyncedTeam[];
  pinned: boolean;
  favorite: boolean;
  favoriteTarget: Target;
  reminderTarget: Target;
  showAuthors: boolean;
  linkUrl: () => string;
  onMoveTo: (place: DocumentPlace) => void;
  onAddPage: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  onCopy: (text: string, what: string) => void;
  onCopyTitleLink: () => void;
  onTogglePin: () => void;
  onCustomReminder: () => void;
  onShowHistory: () => void;
  onToggleAuthors: () => void;
  onDelete: () => void;
}) {
  // Share… and Custom reminder open once the menu has closed: the menu hands focus back to its
  // trigger on close, which would count as a click outside and shut a popover again.
  const afterMenu = useRef<"share" | "remind" | null>(null);
  const title = doc.title || "Untitled";

  return (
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
          if (next === "share") onShare();
          else onCustomReminder();
        }}
      >
        {canEdit && (
          <EditItems
            canMoveToWorkspace={canMoveToWorkspace}
            myTeams={myTeams}
            onMoveTo={onMoveTo}
            onAddPage={onAddPage}
            onRename={onRename}
          />
        )}
        <DropdownMenuItem onSelect={onDuplicate}>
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
            <DropdownMenuItem onSelect={() => onCopy(linkUrl(), "link")}>
              <Link2 aria-hidden="true" />
              Link
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCopy(title, "title")}>
              <Heading aria-hidden="true" />
              Title
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onCopyTitleLink}>
              <FileText aria-hidden="true" />
              Title as link
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                void fetchDocumentMarkdown(workspaceId, doc.id).then(
                  (md) => onCopy(`# ${title}\n\n${md}`, "as Markdown"),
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
        <DropdownMenuItem onSelect={onTogglePin}>
          {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
          {pinned ? "Unpin from your Documents page" : "Pin to your Documents page"}
        </DropdownMenuItem>
        <DropdownMenuItem
          // Rejections are toasted by the sync engine.
          onSelect={() => void toggleFavorite(workspaceId, favoriteTarget).catch(() => {})}
        >
          <Star aria-hidden="true" className={cn(favorite && "fill-amber-400 text-amber-400")} />
          {favorite ? "Unfavorite" : "Favorite"}
          <DropdownMenuShortcut>Alt F</DropdownMenuShortcut>
        </DropdownMenuItem>
        <RemindMeMenuItems
          workspaceId={workspaceId}
          target={reminderTarget}
          onCustom={() => {
            afterMenu.current = "remind";
          }}
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onShowHistory}>
          <FileClock aria-hidden="true" />
          Show document history
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onToggleAuthors}>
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
                void exportDocumentMarkdown(workspaceId, doc.id, docs).catch(() =>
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
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Move, add a page and rename: only for people who can edit. */
function EditItems({
  canMoveToWorkspace,
  myTeams,
  onMoveTo,
  onAddPage,
  onRename,
}: {
  canMoveToWorkspace: boolean;
  myTeams: SyncedTeam[];
  onMoveTo: (place: DocumentPlace) => void;
  onAddPage: () => void;
  onRename: () => void;
}) {
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Move aria-hidden="true" />
          Move to
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem onSelect={() => onMoveTo({ container: "personal" })}>
            My documents
          </DropdownMenuItem>
          {canMoveToWorkspace && (
            <DropdownMenuItem onSelect={() => onMoveTo({ container: "workspace" })}>
              Workspace
            </DropdownMenuItem>
          )}
          {myTeams.length > 0 && <DropdownMenuSeparator />}
          {myTeams.map((t) => (
            <DropdownMenuItem
              key={t.id}
              onSelect={() => onMoveTo({ container: "team", teamId: t.id })}
            >
              {t.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuItem onSelect={onAddPage}>
        <FilePlus2 aria-hidden="true" />
        Add document page
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onRename}>
        <Pencil aria-hidden="true" />
        Rename…
        <DropdownMenuShortcut>⇧R</DropdownMenuShortcut>
      </DropdownMenuItem>
    </>
  );
}
