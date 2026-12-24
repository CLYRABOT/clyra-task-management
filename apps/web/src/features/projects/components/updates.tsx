/**
 * Status updates (health + write-up) for anything that posts them: projects and initiatives.
 * The components know nothing about the owning model; callers pass the mutations in.
 */
import type { ProjectHealth } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { ChevronDown, Ellipsis, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import {
  EmojiPicker,
  LazyRichEditor,
  type ReactionGroup,
  ReactionList,
  type RichEditorHandle,
  relativeTime,
  useUsers,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { HealthBadge, HealthIcon, HealthPicker, healthLabel } from "./health.tsx";

type UpdateBody = Record<string, unknown>;

/** The fields of a posted update these components read. */
export type StatusUpdate = {
  id: string;
  userId: string;
  health: ProjectHealth;
  body: unknown;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
};

/** Write a new update, or edit `editing`. `onSubmit` fires the mutation; the composer closes. */
export function StatusUpdateComposer({
  workspaceId,
  editing,
  defaultHealth = "on_track",
  placeholder,
  onSubmit,
  onDone,
}: {
  workspaceId: string;
  editing?: StatusUpdate;
  defaultHealth?: ProjectHealth;
  placeholder: string;
  onSubmit: (input: { health: ProjectHealth; body: UpdateBody }) => void;
  onDone: () => void;
}) {
  const [health, setHealth] = useState<ProjectHealth>(editing?.health ?? defaultHealth);
  const [empty, setEmpty] = useState(!editing);
  const editor = useRef<RichEditorHandle>(null);

  const submit = () => {
    const body = editor.current?.getJSON();
    if (!body || editor.current?.isEmpty()) return;
    onSubmit({ health, body });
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
          content={editing?.body as UpdateBody | undefined}
          workspaceId={workspaceId}
          label="Update"
          placeholder={placeholder}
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
export function StatusUpdateCard({
  workspaceId,
  update,
  viewerId,
  canDelete,
  reactions,
  placeholder,
  onToggleReaction,
  onEdit,
  onDelete,
}: {
  workspaceId: string;
  update: StatusUpdate;
  viewerId: string;
  /** Admins may delete anyone's update; authors their own. */
  canDelete: boolean;
  reactions: ReactionGroup[];
  placeholder: string;
  onToggleReaction: (emoji: string) => void;
  onEdit: (input: { health: ProjectHealth; body: UpdateBody }) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const users = useUsers(workspaceId);
  const author = users.find((u) => u.id === update.userId);
  const mine = update.userId === viewerId;

  if (editing)
    return (
      <StatusUpdateComposer
        workspaceId={workspaceId}
        editing={update}
        placeholder={placeholder}
        onSubmit={onEdit}
        onDone={() => setEditing(false)}
      />
    );

  return (
    <article
      aria-label={`Update by ${author?.name ?? "someone"}`}
      className="group rounded-lg border bg-background shadow-xs"
    >
      <header className="flex items-center gap-2 px-4 pt-3 text-[12px]">
        <HealthBadge health={update.health} />
        <span className="text-muted-foreground/60">·</span>
        {author && (
          <UserAvatar id={author.id} name={author.name} image={author.image} className="size-4" />
        )}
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
              <DropdownMenuItem variant="destructive" className="text-[13px]" onSelect={onDelete}>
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
          content={update.body as UpdateBody}
          workspaceId={workspaceId}
          label="Update"
          className="text-[14px] leading-relaxed"
        />
      </div>
      <footer className="flex flex-wrap items-center gap-1 px-3 pb-3">
        <ReactionList
          groups={reactions}
          workspaceId={workspaceId}
          viewerId={viewerId}
          onToggle={onToggleReaction}
          size="sm"
        />
        <EmojiPicker label="Add reaction" onPick={(e) => e.emoji && onToggleReaction(e.emoji)}>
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
