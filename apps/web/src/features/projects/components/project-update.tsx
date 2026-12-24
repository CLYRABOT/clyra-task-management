/** Project updates: the shared status-update components wired to the project mutations. */
import type { ProjectHealth, SyncedProject, SyncedProjectUpdate } from "@clyra/domain";
import { toast } from "@clyra/ui/components/sonner";
import {
  createProjectUpdate,
  deleteProjectUpdate,
  editProjectUpdate,
  toggleProjectUpdateReaction,
  useProjectUpdateReactions,
} from "#/features/issues/index.ts";
import { StatusUpdateCard, StatusUpdateComposer } from "./updates.tsx";

const PLACEHOLDER = "Write a project update… What's done, what's next, what's in the way?";
// Rejections are shown by the sync engine.
const ignore = () => {};

export function UpdateComposer({
  project,
  defaultHealth,
  onDone,
}: {
  project: SyncedProject;
  defaultHealth?: ProjectHealth;
  onDone: () => void;
}) {
  return (
    <StatusUpdateComposer
      workspaceId={project.workspaceId}
      defaultHealth={defaultHealth}
      placeholder={PLACEHOLDER}
      onDone={onDone}
      onSubmit={({ health, body }) =>
        createProjectUpdate(project.workspaceId, { projectId: project.id, health, body }).then(
          () => toast("Update posted"),
          ignore,
        )
      }
    />
  );
}

export function UpdateCard({
  project,
  update,
  viewerId,
  canDelete,
}: {
  project: SyncedProject;
  update: SyncedProjectUpdate;
  viewerId: string;
  canDelete: boolean;
}) {
  const ws = project.workspaceId;
  const reactions = useProjectUpdateReactions(update.id, viewerId);
  return (
    <StatusUpdateCard
      workspaceId={ws}
      update={update}
      viewerId={viewerId}
      canDelete={canDelete}
      reactions={reactions}
      placeholder={PLACEHOLDER}
      onToggleReaction={(emoji) =>
        void toggleProjectUpdateReaction(ws, update, emoji).catch(ignore)
      }
      onEdit={(patch) => void editProjectUpdate(ws, update.id, patch).catch(ignore)}
      onDelete={() =>
        void deleteProjectUpdate(ws, update.id).then(() => toast("Update deleted"), ignore)
      }
    />
  );
}
