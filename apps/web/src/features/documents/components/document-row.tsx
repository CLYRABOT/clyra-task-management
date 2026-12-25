/** One row of the Documents page: icon, title, path, owner and when it was last edited. */
import type { SyncedDocument, SyncedUser } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRight, FileText, Pin } from "lucide-react";
import type { DragEvent } from "react";
import { relativeTime } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { documentPath } from "../model/link.ts";

export function DocumentRow({
  doc,
  depth = 0,
  path,
  owner,
  workspaceKey,
  pinned = false,
  hasChildren = false,
  expanded = false,
  dimmed = false,
  onToggle,
  drag,
}: {
  doc: SyncedDocument;
  depth?: number;
  path: string[];
  owner: SyncedUser | undefined;
  workspaceKey: string;
  pinned?: boolean;
  hasChildren?: boolean;
  expanded?: boolean;
  dimmed?: boolean;
  onToggle?: () => void;
  /** Pinned rows can be dragged to reorder. */
  drag?: {
    onDragStart: (e: DragEvent) => void;
    onDragOver: (e: DragEvent) => void;
    onDrop: (e: DragEvent) => void;
  };
}) {
  const title = doc.title || "Untitled";
  return (
    <li
      className={cn(
        "group flex h-10 items-center gap-2 border-b border-border/50 pr-3 text-[13px] hover:bg-accent/40 md:pr-4",
        dimmed && "opacity-60",
      )}
      style={{ paddingLeft: `${12 + depth * 20}px` }}
      draggable={drag ? true : undefined}
      {...drag}
    >
      {hasChildren ? (
        <button
          type="button"
          onClick={onToggle}
          aria-label={expanded ? `Collapse ${title}` : `Expand ${title}`}
          aria-expanded={expanded}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <ChevronRight
            className={cn("size-3.5 transition-transform", expanded && "rotate-90")}
            aria-hidden="true"
          />
        </button>
      ) : (
        <span className="size-5 shrink-0" />
      )}
      <Link
        {...documentPath(workspaceKey, doc)}
        className="flex min-w-0 flex-1 items-center gap-2 outline-none focus-visible:underline"
      >
        <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {doc.icon ?? <FileText className="size-4 text-muted-foreground" />}
        </span>
        <span className="truncate font-medium text-foreground">{title}</span>
        {path.length > 0 && (
          <span className="hidden truncate text-muted-foreground sm:inline">
            {path.join(" › ")}
          </span>
        )}
        {pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
      </Link>
      {owner && <UserAvatar id={owner.id} name={owner.name} image={owner.image} />}
      <span className="w-20 shrink-0 text-right text-[12px] text-muted-foreground tabular-nums">
        {relativeTime(doc.lastEditedAt ?? doc.updatedAt)}
      </span>
    </li>
  );
}
