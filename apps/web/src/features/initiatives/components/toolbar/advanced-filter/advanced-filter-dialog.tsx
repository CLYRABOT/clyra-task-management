/**
 * The advanced filter builder: nested AND/OR groups. It edits a draft and applies it on Apply;
 * unfinished rows (nothing picked yet) are dropped then. A dialog because nested rules need
 * room, unlike the rest of the list's controls.
 */
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { useState } from "react";
import type { InitiativeLookups } from "../../../data/use-initiative-list.ts";
import { EMPTY_FILTER, type FilterGroup, pruneFilter } from "../../../model/filters.ts";
import { setInitiativesView } from "../../../store/view-store.ts";
import { GroupEditor } from "./group-editor.tsx";

export function AdvancedFilterDialog({
  open,
  onOpenChange,
  workspaceId,
  filter,
  lookups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  filter: FilterGroup;
  lookups: InitiativeLookups;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Advanced filter</DialogTitle>
          <DialogDescription>
            Combine conditions with all (AND) or any (OR), and nest groups for more.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the current filter. */}
        {open && (
          <Builder
            initial={filter}
            lookups={lookups}
            onCancel={() => onOpenChange(false)}
            onApply={(next) => {
              setInitiativesView(workspaceId, { filter: pruneFilter(next) });
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Builder({
  initial,
  lookups,
  onCancel,
  onApply,
}: {
  initial: FilterGroup;
  lookups: InitiativeLookups;
  onCancel: () => void;
  onApply: (next: FilterGroup) => void;
}) {
  const [draft, setDraft] = useState<FilterGroup>(initial);
  return (
    <>
      <div className="max-h-[60vh] overflow-y-auto">
        <GroupEditor group={draft} onChange={setDraft} lookups={lookups} />
      </div>
      <DialogFooter className="gap-2 sm:justify-between">
        <Button variant="ghost" size="sm" onClick={() => setDraft(EMPTY_FILTER)}>
          Clear all
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => onApply(draft)}>
            Apply
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
