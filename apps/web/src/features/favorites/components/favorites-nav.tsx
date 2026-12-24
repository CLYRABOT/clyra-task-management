/**
 * The sidebar's Favorites section: shown once there's a favorite. Folders and loose favorites
 * share one order; drag to reorder, or onto a folder to file a favorite in it.
 */
import type { SyncedFavorite, SyncedFavoriteFolder } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import { ChevronRight, Ellipsis, Folder, FolderPlus, Pencil, Trash2, X } from "lucide-react";
import { type DragEvent, useState } from "react";
import {
  createFavoriteFolder,
  deleteFavoriteFolder,
  moveFavorite,
  removeFavorite,
  updateFavoriteFolder,
  useFavoriteFolders,
  useFavorites,
} from "#/features/issues/index.ts";
import { NavLink, navItemClass, Section } from "#/shared/components/sidebar-nav.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useFavoriteEntry } from "../data/use-favorite-entry.ts";
import { dropIndex, type Ordered, orderAt } from "../model/order.ts";
import { FavoriteIcon } from "./favorite-icon.tsx";

type Drag = { type: "favorite" | "folder"; id: string };
type Marker = { id: string; place: "before" | "after" | "into" };
// Rejections are toasted by the sync engine.
const ignore = () => {};

const markerClass = (m: Marker | null, id: string) =>
  m?.id !== id
    ? undefined
    : m.place === "before"
      ? "shadow-[inset_0_2px_0_var(--primary)]"
      : m.place === "after"
        ? "shadow-[inset_0_-2px_0_var(--primary)]"
        : "ring-1 ring-primary";

export function FavoritesNav() {
  const workspace = useCurrentWorkspace();
  const ws = workspace.id;
  const favorites = useFavorites(ws);
  const folders = useFavoriteFolders(ws);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [marker, setMarker] = useState<Marker | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  if (favorites.length === 0 && folders.length === 0) return null;

  const top: (Ordered & { folder?: SyncedFavoriteFolder; favorite?: SyncedFavorite })[] = [
    ...folders.map((f) => ({ id: f.id, sortOrder: f.sortOrder, folder: f })),
    ...favorites
      .filter((f) => !f.folderId)
      .map((f) => ({ id: f.id, sortOrder: f.sortOrder, favorite: f })),
  ].sort((a, b) => a.sortOrder - b.sortOrder);
  const inFolder = (folderId: string) => favorites.filter((f) => f.folderId === folderId);

  const end = () => {
    setDrag(null);
    setMarker(null);
  };
  const start = (d: Drag) => (e: DragEvent) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", d.id);
    setDrag(d);
  };

  /** Over a row in `container` (null = top level): mark before or after it. */
  const over = (id: string, container: string | null) => (e: DragEvent<HTMLElement>) => {
    if (!drag || drag.id === id) return;
    // Folders don't nest.
    if (drag.type === "folder" && container !== null) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setMarker({ id, place: e.clientY > rect.top + rect.height / 2 ? "after" : "before" });
  };

  const dropOn = (id: string, container: string | null) => (e: DragEvent) => {
    e.preventDefault();
    if (!drag || !marker || marker.id !== id || marker.place === "into") return end();
    const list: Ordered[] = container === null ? top : inFolder(container);
    const sortOrder = orderAt(
      list.filter((i) => i.id !== drag.id),
      dropIndex(list, drag.id, id, marker.place === "after"),
    );
    if (drag.type === "folder") updateFavoriteFolder(ws, drag.id, { sortOrder }).catch(ignore);
    else moveFavorite(ws, drag.id, { folderId: container, sortOrder }).catch(ignore);
    end();
  };

  /** Over a folder's heading: a favorite goes in; a folder reorders around it. */
  const overFolder = (folderId: string) => (e: DragEvent<HTMLElement>) => {
    if (!drag || drag.id === folderId) return;
    if (drag.type === "folder") return over(folderId, null)(e);
    e.preventDefault();
    setMarker({ id: folderId, place: "into" });
  };
  const dropOnFolder = (folderId: string) => (e: DragEvent) => {
    if (drag?.type === "folder") return dropOn(folderId, null)(e);
    e.preventDefault();
    if (drag && marker?.place === "into") moveFavorite(ws, drag.id, { folderId }).catch(ignore);
    end();
  };

  const toggleFolder = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Section
      title="Favorites"
      action={
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="New folder"
          title="New folder"
          className="text-muted-foreground opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100"
          onClick={() => setRenaming(createFavoriteFolder(ws, "New folder"))}
        >
          <FolderPlus aria-hidden="true" />
        </Button>
      }
    >
      <ul
        aria-label="Favorites"
        className="flex flex-col gap-px"
        onDragLeave={() => setMarker(null)}
      >
        {top.map((item) =>
          item.folder ? (
            <li key={item.id}>
              <FolderRow
                folder={item.folder}
                open={!collapsed.has(item.id)}
                renaming={renaming === item.id}
                onToggle={() => toggleFolder(item.id)}
                onRename={() => setRenaming(item.id)}
                onRenamed={(name) => {
                  setRenaming(null);
                  if (name && name !== item.folder?.name)
                    updateFavoriteFolder(ws, item.id, { name }).catch(ignore);
                }}
                onDelete={() => deleteFavoriteFolder(ws, item.id).catch(ignore)}
                className={markerClass(marker, item.id)}
                dragProps={{
                  draggable: renaming !== item.id,
                  onDragStart: start({ type: "folder", id: item.id }),
                  onDragOver: overFolder(item.id),
                  onDrop: dropOnFolder(item.id),
                  onDragEnd: end,
                }}
              />
              {!collapsed.has(item.id) && (
                <ul aria-label={item.folder.name} className="mt-px flex flex-col gap-px pl-4">
                  {inFolder(item.id).length === 0 && (
                    <li className="px-2 py-1 text-[12px] text-muted-foreground">
                      Drag favorites here
                    </li>
                  )}
                  {inFolder(item.id).map((f) => (
                    <FavoriteRow
                      key={f.id}
                      favorite={f}
                      className={markerClass(marker, f.id)}
                      dragProps={{
                        draggable: true,
                        onDragStart: start({ type: "favorite", id: f.id }),
                        onDragOver: over(f.id, item.id),
                        onDrop: dropOn(f.id, item.id),
                        onDragEnd: end,
                      }}
                    />
                  ))}
                </ul>
              )}
            </li>
          ) : item.favorite ? (
            <FavoriteRow
              key={item.id}
              favorite={item.favorite}
              className={markerClass(marker, item.id)}
              dragProps={{
                draggable: true,
                onDragStart: start({ type: "favorite", id: item.id }),
                onDragOver: over(item.id, null),
                onDrop: dropOn(item.id, null),
                onDragEnd: end,
              }}
            />
          ) : null,
        )}
      </ul>
    </Section>
  );
}

type DragProps = {
  draggable: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent) => void;
  onDragEnd: () => void;
};

function FavoriteRow({
  favorite,
  className,
  dragProps,
}: {
  favorite: SyncedFavorite;
  className?: string;
  dragProps: DragProps;
}) {
  const workspace = useCurrentWorkspace();
  const entry = useFavoriteEntry(favorite);
  // Its target is gone or out of reach: hidden, but kept so access coming back restores it.
  if (!entry) return null;
  return (
    <li {...dragProps} className={cn("group/fav relative rounded-md", className)}>
      <NavLink
        {...entry.link}
        icon={<FavoriteIcon spec={entry.icon} />}
        label={entry.label}
        detail={entry.detail}
        className="pr-7"
      />
      <button
        type="button"
        aria-label={`Remove ${entry.label} from favorites`}
        title="Remove from favorites"
        onClick={() => removeFavorite(workspace.id, favorite.id).catch(ignore)}
        className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-sidebar-accent hover:text-foreground group-hover/fav:opacity-100 focus-visible:opacity-100"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </li>
  );
}

function FolderRow({
  folder,
  open,
  renaming,
  onToggle,
  onRename,
  onRenamed,
  onDelete,
  className,
  dragProps,
}: {
  folder: SyncedFavoriteFolder;
  open: boolean;
  renaming: boolean;
  onToggle: () => void;
  onRename: () => void;
  onRenamed: (name: string) => void;
  onDelete: () => void;
  className?: string;
  dragProps: DragProps;
}) {
  return (
    <div {...dragProps} className={cn("group/folder relative rounded-md", className)}>
      {renaming ? (
        <div className={cn(navItemClass, "bg-sidebar-accent")}>
          <Folder className="size-3.5 shrink-0" aria-hidden="true" />
          <input
            // biome-ignore lint/a11y/noAutofocus: renaming starts from an explicit action
            autoFocus
            aria-label="Folder name"
            defaultValue={folder.name}
            maxLength={80}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => onRenamed(e.currentTarget.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = folder.name;
                e.currentTarget.blur();
              }
            }}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          onDoubleClick={onRename}
          className={cn(navItemClass, "w-full pr-7")}
        >
          <Folder className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{folder.name}</span>
          <ChevronRight
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
            aria-hidden="true"
          />
        </button>
      )}
      {!renaming && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${folder.name} folder actions`}
              className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-sidebar-accent hover:text-foreground group-hover/folder:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <Ellipsis className="size-3.5" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-40"
            // Renaming focuses the name input; returning focus to the trigger would end it.
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuItem className="text-[13px]" onSelect={onRename}>
              <Pencil aria-hidden="true" /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" className="text-[13px]" onSelect={onDelete}>
              <Trash2 aria-hidden="true" /> Delete folder
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
