/** Project updates: the composer (health + write-up) and a posted update with its reactions. */
import type { ProjectHealth, SyncedProject, SyncedProjectUpdate } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { ChevronDown, Ellipsis, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import {
  createProjectUpdate,
  deleteProjectUpdate,
  EmojiPicker,
  editProjectUpdate,
  LazyRichEditor,
  ReactionList,
  type RichEditorHandle,
  relativeTime,
  toggleProjectUpdateReaction,
  useProjectUpdateReactions,
  useUsers,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { HealthBadge, HealthIcon, HealthPicker, healthLabel } from "./health.tsx";

/** Write a new update, or edit `editing` (your own). */
export function UpdateComposer({
  project,
  editing,
  defaultHealth = "on_track",
  onDone,
}: {
  project: SyncedProject;
  editing?: SyncedProjectUpdate;
  defaultHealth?: ProjectHealth;
  onDone: () => void;
}) {
  const [health, setHealth] = useState<ProjectHealth>(editing?.health ?? defaultHealth);
  const [empty, setEmpty] = useState(!editing);
  const editor = useRef<RichEditorHandle>(null);

  const submit = () => {
    const body = editor.current?.getJSON();
    if (!body || editor.current?.isEmpty()) return;
    const pending = editing
      ? editProjectUpdate(project.workspaceId, editing.id, { health, body })
      : createProjectUpdate(project.workspaceId, { projectId: project.id, health, body });
    // Rejections are shown by the sync engine; the composer closes either way.
    pending.then(
      () => !editing && toast("Update posted"),
      () => {},
    );
    onDone();
  };

  return (
    <section
      aria-label={editing ? "Edit update" : "New update"}
      className="rounded-lg border bg-background shadow-xs"
    >
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <HealthPicker value={health} onChange={setHealth}>
          <button
            type="button"
            aria-label={`Health: ${healthLabel(health)}`}
            className="flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium hover:bg-accent data-[state=open]:bg-accent"
          >
            <HealthIcon health={health} />
            {healthLabel(health)}
            <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
          </button>
        </HealthPicker>
      </div>
      <div className="px-4 py-3">
        <LazyRichEditor
          ref={editor}
          canEdit
          autofocus
          content={editing?.body}
          workspaceId={project.workspaceId}
          label="Update"
          placeholder="Write a project update… What's done, what's next, what's in the way?"
          className="min-h-24 text-[14px] leading-relaxed"
          onSubmit={submit}
          onCancel={onDone}
          onEmptyChange={setEmpty}
        />
      </div>
      <div className="flex items-center justify-end gap-2 border-t px-3 py-2">
        <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="h-7" disabled={empty} onClick={submit}>
          {editing ? "Save" : "Post update"}
        </Button>
      </div>
    </section>
  );
}

/** A posted update: health, author, write-up, reactions; the author can edit or delete it. */
export function UpdateCard({
  project,
  update,
  viewerId,
  canDelete,
}: {
  project: SyncedProject;
  update: SyncedProjectUpdate;
  viewerId: string;
  /** Admins may delete anyone's update; authors their own. */
  canDelete: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const users = useUsers(project.workspaceId);
  const author = users.find((u) => u.id === update.userId);
  const reactions = useProjectUpdateReactions(update.id, viewerId);
  const mine = update.userId === viewerId;
  const toggle = (emoji: string) =>
    void toggleProjectUpdateReaction(project.workspaceId, update, emoji).catch(() => {});

  if (editing)
    return <UpdateComposer project={project} editing={update} onDone={() => setEditing(false)} />;

  return (
    <article
      aria-label={`Update by ${author?.name ?? "someone"}`}
      className="group rounded-lg border bg-background shadow-xs"
    >
      <header className="flex items-center gap-2 px-4 pt-3 text-[12px]">
        <HealthBadge health={update.health} />
        <span className="text-muted-foreground/60">·</span>
        {author && <UserAvatar name={author.name} image={author.image} className="size-4" />}
        <span className="font-medium">{author?.name ?? "Someone"}</span>
        <time
          dateTime={update.createdAt}
          title={new Date(update.createdAt).toLocaleString()}
          className="text-muted-foreground"
        >
          {relativeTime(update.createdAt)}
        </time>
        {update.editedAt && <span className="text-muted-foreground">(edited)</span>}
        {(mine || canDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto size-6 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                aria-label="Update actions"
              >
                <Ellipsis className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              {mine && (
                <DropdownMenuItem className="text-[13px]" onSelect={() => setEditing(true)}>
                  <Pencil aria-hidden="true" /> Edit
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                className="text-[13px]"
                onSelect={() =>
                  void deleteProjectUpdate(project.workspaceId, update.id).then(
                    () => toast("Update deleted"),
                    () => {},
                  )
                }
              >
                <Trash2 aria-hidden="true" /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <div className="px-4 py-2">
        <LazyRichEditor
          key={update.updatedAt}
          canEdit={false}
          content={update.body}
          workspaceId={project.workspaceId}
          label="Update"
          className="text-[14px] leading-relaxed"
        />
      </div>
      <footer className="flex flex-wrap items-center gap-1 px-3 pb-3">
        <ReactionList
          groups={reactions}
          workspaceId={project.workspaceId}
          viewerId={viewerId}
          onToggle={toggle}
          size="sm"
        />
        <EmojiPicker label="Add reaction" onPick={(e) => e.emoji && toggle(e.emoji)}>
          <button
            type="button"
            aria-label="Add reaction"
            title="Add reaction"
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent [&_svg]:size-3.5"
          >
            <SmilePlus />
          </button>
        </EmojiPicker>
      </footer>
    </article>
  );
}
