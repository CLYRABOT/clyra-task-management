/**
 * Initiative updates: post one (health + write-up), read the latest, expand to the history.
 * The latest update's health is the initiative's health in the list.
 */
import type { SyncedInitiative, SyncedInitiativeUpdate } from "@clyra/domain";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { PenLine, Plus } from "lucide-react";
import { useState } from "react";
import {
  createInitiativeUpdate,
  deleteInitiativeUpdate,
  editInitiativeUpdate,
  toggleInitiativeUpdateReaction,
  useInitiativeUpdateReactions,
  useInitiativeUpdates,
} from "#/features/issues/index.ts";
import { StatusUpdateCard, StatusUpdateComposer } from "#/features/projects/index.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const PLACEHOLDER = "Write an initiative update… How is it going, what changed, what's at risk?";
// Rejections are shown by the sync engine.
const ignore = () => {};

export function InitiativeUpdates({
  initiative,
  canEdit,
}: {
  initiative: SyncedInitiative;
  canEdit: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const viewerId = useMe().user.id;
  const updates = useInitiativeUpdates(initiative.id);
  const [composing, setComposing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const canModerate = workspace.role === "owner" || workspace.role === "admin";
  const latest = updates[0];
  const shown = showAll ? updates : updates.slice(0, 1);
  const ws = initiative.workspaceId;

  return (
    <section aria-labelledby="updates-heading" className="mt-8 flex flex-col gap-2">
      <h2 id="updates-heading" className="sr-only">
        Updates
      </h2>
      {composing ? (
        <StatusUpdateComposer
          workspaceId={ws}
          defaultHealth={latest?.health}
          placeholder={PLACEHOLDER}
          onDone={() => setComposing(false)}
          onSubmit={({ health, body }) =>
            createInitiativeUpdate(ws, { initiativeId: initiative.id, health, body }).then(
              () => toast("Update posted"),
              ignore,
            )
          }
        />
      ) : (
        canEdit && (
          <button
            type="button"
            onClick={() => setComposing(true)}
            className={cn(
              "flex items-center justify-center gap-2 rounded-lg border text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground",
              latest ? "h-9 border-dashed" : "h-16",
            )}
          >
            {latest ? (
              <Plus className="size-4" aria-hidden="true" />
            ) : (
              <PenLine className="size-4" aria-hidden="true" />
            )}
            {latest ? "New update" : "Write first initiative update"}
          </button>
        )
      )}
      {shown.map((u) => (
        <InitiativeUpdateCard key={u.id} update={u} viewerId={viewerId} canDelete={canModerate} />
      ))}
      {updates.length > 1 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="self-start rounded px-1 text-[12px] text-muted-foreground hover:text-foreground"
        >
          {showAll
            ? "Show only the latest update"
            : `Show ${updates.length - 1} earlier ${updates.length === 2 ? "update" : "updates"}`}
        </button>
      )}
    </section>
  );
}

function InitiativeUpdateCard({
  update,
  viewerId,
  canDelete,
}: {
  update: SyncedInitiativeUpdate;
  viewerId: string;
  canDelete: boolean;
}) {
  const ws = update.workspaceId;
  const reactions = useInitiativeUpdateReactions(update.id, viewerId);
  return (
    <StatusUpdateCard
      workspaceId={ws}
      update={update}
      viewerId={viewerId}
      canDelete={canDelete}
      reactions={reactions}
      placeholder={PLACEHOLDER}
      onToggleReaction={(emoji) =>
        void toggleInitiativeUpdateReaction(ws, update, emoji).catch(ignore)
      }
      onEdit={(patch) => void editInitiativeUpdate(ws, update.id, patch).catch(ignore)}
      onDelete={() =>
        void deleteInitiativeUpdate(ws, update.id).then(() => toast("Update deleted"), ignore)
      }
    />
  );
}
