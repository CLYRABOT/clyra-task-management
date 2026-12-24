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
import { useState } from "react";
import { useFavorites } from "#/features/issues/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useFavoriteEntry } from "../data/use-favorite-entry.ts";
import { FavoriteIcon } from "./favorite-icon.tsx";

/** Mount once in the app shell. */
export function FavoritesPicker() {
  const workspace = useCurrentWorkspace();
  const favorites = useFavorites(workspace.id);
  const [open, setOpen] = useState(false);

  useShortcut(
    { id: "open-favorite", keys: "o f", label: "Open favorite", group: "Navigation" },
    () => setOpen(true),
  );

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
