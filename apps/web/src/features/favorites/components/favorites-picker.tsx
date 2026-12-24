/** "Open favorite": O then F opens a searchable list of the viewer's favorites. */
import type { SyncedFavorite } from "@clyra/domain";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { type NavigateOptions, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useFavorites } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useFavoriteEntry } from "../data/use-favorite-entry.ts";
import { FavoriteIcon } from "./favorite-icon.tsx";

/** How long after O the F still counts as the second key. */
const SEQUENCE_MS = 1000;

/** Mount once in the app shell. */
export function FavoritesPicker() {
  const workspace = useCurrentWorkspace();
  const favorites = useFavorites(workspace.id);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let pressedO = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const key = e.key.toLowerCase();
      if (key === "o") {
        pressedO = Date.now();
        return;
      }
      if (key === "f" && Date.now() - pressedO < SEQUENCE_MS) {
        pressedO = 0;
        // Claimed here so single-key F shortcuts (the list filters) leave it alone.
        e.preventDefault();
        setOpen(true);
      }
    };
    // Capture phase: runs before the bubbling listeners that own plain F.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Open favorite"
      description="Search your favorites and open one."
      showCloseButton={false}
    >
      <CommandInput placeholder="Open favorite…" aria-label="Search favorites" />
      <CommandList>
        <CommandEmpty>
          {favorites.length ? "No matching favorites" : "No favorites yet. Star a page to add one."}
        </CommandEmpty>
        <CommandGroup heading="Favorites">
          {favorites.map((f) => (
            <PickerItem key={f.id} favorite={f} onDone={() => setOpen(false)} />
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

function PickerItem({ favorite, onDone }: { favorite: SyncedFavorite; onDone: () => void }) {
  const entry = useFavoriteEntry(favorite);
  const navigate = useNavigate();
  if (!entry) return null;
  return (
    <CommandItem
      value={`${entry.label} ${entry.detail ?? ""} ${favorite.id}`}
      onSelect={() => {
        onDone();
        void navigate(entry.link as NavigateOptions);
      }}
      className="gap-2 text-[13px]"
    >
      <FavoriteIcon spec={entry.icon} />
      <span className="truncate">{entry.label}</span>
      {entry.detail && <span className="truncate text-muted-foreground">{entry.detail}</span>}
    </CommandItem>
  );
}
