/** "Open favorite": O then F opens a searchable list of the viewer's favorites. */
import { type SyncedFavorite, todayIn } from "@clyra/domain";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { RowPreview } from "@clyra/ui/composition/picker";
import { type NavigateOptions, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  CyclePreview,
  IssuePreview,
  PreviewCard,
  ProjectPreview,
  shortDate,
  TeamPreview,
  useCycle,
  useDocument,
  useFavorites,
  useInitiative,
  useIssue,
  useProject,
  useTeams,
} from "#/features/issues/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { type FavoriteEntry, useFavoriteEntry } from "../data/use-favorite-entry.ts";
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
  const value = `${entry.label} ${entry.detail ?? ""} ${favorite.id}`;
  return (
    <RowPreview
      value={value}
      preview={<FavoritePreview entry={entry} />}
      className="p-0"
      onEscape={onDone}
    >
      <CommandItem
        value={value}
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
    </RowPreview>
  );
}

/** The same card the pickers show for the favorite's entity; pages get a plain one. */
function FavoritePreview({ entry }: { entry: FavoriteEntry }) {
  const { favorite } = entry;
  const workspace = useCurrentWorkspace();
  const issue = useIssue(favorite.issueId);
  const project = useProject(favorite.projectId);
  const cycle = useCycle(favorite.cycleId);
  const initiative = useInitiative(favorite.initiativeId);
  const document = useDocument(workspace.id, favorite.documentId);
  const team = useTeams(workspace.id).find((t) => t.id === favorite.teamId);
  if (issue) return <IssuePreview issue={issue} />;
  if (project) return <ProjectPreview project={project} />;
  if (cycle) return <CyclePreview cycle={cycle} today={todayIn(LOCAL_ZONE)} />;
  if (team) return <TeamPreview team={team} />;
  const icon = <FavoriteIcon spec={entry.icon} />;
  if (initiative) {
    return (
      <PreviewCard
        icon={icon}
        title={initiative.name}
        description={initiative.summary}
        stat="Initiative"
        aside={initiative.targetDate && `Target ${shortDate(initiative.targetDate)}`}
      />
    );
  }
  if (document) {
    return (
      <PreviewCard
        icon={icon}
        title={entry.label}
        stat="Document"
        aside={`Last edited ${shortDate(document.updatedAt)}`}
      />
    );
  }
  return <PreviewCard icon={icon} title={entry.label} stat={entry.detail ?? "Page"} />;
}

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
