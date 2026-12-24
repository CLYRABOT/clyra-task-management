import type { SyncedComment } from "@clyra/domain";
import type { JSONContent } from "@clyra/richtext";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { useSelector } from "@tanstack/react-store";
import {
  ChevronRight,
  CircleCheck,
  Link2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  SmilePlus,
  Trash2,
} from "lucide-react";
import { type ComponentProps, useRef, useState } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { ReactionList } from "../components/reactions.tsx";
import { UserHoverCard } from "../components/user-hover-card.tsx";
import { type CommentThread as Thread, useCommentReactions } from "../data/hooks.ts";
import {
  createComment,
  deleteComment,
  resolveCommentThread,
  toggleCommentReaction,
  updateComment,
} from "../data/mutations.ts";
import { issuesStore } from "../data/store.ts";
import { relativeTime } from "../lib/format.ts";
import { EmojiPicker } from "./emoji-picker.tsx";
import { RichEditor, type RichEditorHandle } from "./rich-editor.tsx";

type Scope = { workspaceId: string; issueId: string; viewerId: string };

/** The comment's address on the issue page: the issue URL with `#comment-<id>`. */
export const commentAnchor = (id: string) => `comment-${id}`;

/**
 * A rich text box with a submit button: new comments, replies and edits. Mod-Enter submits,
 * Escape cancels (when there's something to cancel to).
 */
function CommentBox({
  workspaceId,
  issueId,
  initial,
  label,
  placeholder,
  submitLabel,
  autofocus,
  onSubmit,
  onCancel,
}: {
  workspaceId: string;
  issueId: string;
  initial?: JSONContent;
  label: string;
  placeholder: string;
  submitLabel: string;
  autofocus?: boolean;
  /** Resolves when the comment is saved locally; the box clears unless it's an edit. */
  onSubmit: (body: JSONContent) => Promise<void> | void;
  onCancel?: () => void;
}) {
  const editor = useRef<RichEditorHandle>(null);
  const [empty, setEmpty] = useState(!initial);
  const submit = () => {
    const body = editor.current?.getJSON();
    if (!body || editor.current?.isEmpty()) return;
    void onSubmit(body);
    if (!initial) {
      editor.current?.clear();
      setEmpty(true);
    }
  };
  return (
    <div className="rounded-lg border bg-background shadow-xs focus-within:border-ring/60">
      <RichEditor
        ref={editor}
        content={initial}
        canEdit
        workspaceId={workspaceId}
        issueId={issueId}
        label={label}
        placeholder={placeholder}
        autofocus={autofocus}
        className="max-h-[60vh] min-h-10 overflow-y-auto px-3 pt-2.5 pb-1 text-[14px] leading-relaxed"
        onSubmit={submit}
        onCancel={onCancel}
        onEmptyChange={setEmpty}
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        <IconButton label="Attach files" onClick={() => editor.current?.pickFiles("file")}>
          <Paperclip />
        </IconButton>
        <div className="ml-auto flex items-center gap-1.5">
          {onCancel && (
            <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            disabled={empty}
            onClick={submit}
            title={`${submitLabel} (Ctrl+Enter)`}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The box at the end of the activity feed. */
export function CommentComposer({ workspaceId, issueId }: Omit<Scope, "viewerId">) {
  return (
    <CommentBox
      workspaceId={workspaceId}
      issueId={issueId}
      label="Leave a comment"
      placeholder="Leave a comment… Type @ to mention"
      submitLabel="Comment"
      onSubmit={(body) => createComment(workspaceId, issueId, body)}
    />
  );
}

/**
 * A thread: its first comment, the replies, and a reply box that opens on demand. A resolved
 * thread folds into one line (who resolved it, and how it started) until someone opens it.
 */
export function CommentThread({ thread, ...scope }: Scope & { thread: Thread }) {
  const [replying, setReplying] = useState(false);
  const { root } = thread;
  // A link to one of its comments (#comment-<id>) opens a folded thread.
  const [expanded, setExpanded] = useState(() =>
    [root, ...thread.replies].some((c) => window.location.hash === `#${commentAnchor(c.id)}`),
  );
  const resolver = useSelector(issuesStore, (s) =>
    root.resolvedById ? s.users.find((u) => u.id === root.resolvedById) : undefined,
  );
  const resolved = Boolean(root.resolvedAt);
  const label = `Thread started by ${userName(root.userId)}`;
  const toggleResolved = () => {
    void resolveCommentThread(scope.workspaceId, root.id, !resolved);
    if (!resolved) setExpanded(false);
  };

  if (resolved && !expanded)
    return (
      <section aria-label={label} className="rounded-lg border bg-subtle/40">
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-[13px] text-muted-foreground hover:text-foreground"
        >
          <CircleCheck className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          <span className="shrink-0">
            <span className="font-medium text-foreground">{resolver?.name ?? "Someone"}</span>{" "}
            resolved a thread
          </span>
          <span className="min-w-0 truncate">· {plainText(root.body as JSONContent)}</span>
          {thread.replies.length > 0 && (
            <span className="shrink-0">
              · {thread.replies.length} {thread.replies.length === 1 ? "reply" : "replies"}
            </span>
          )}
          <ChevronRight className="ml-auto size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </section>
    );

  return (
    <section aria-label={label} className="rounded-lg border bg-card text-card-foreground">
      {resolved && (
        <div className="flex items-center gap-2 border-b bg-subtle/40 px-3 py-1.5 text-[12px] text-muted-foreground">
          <CircleCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
          Resolved by {resolver?.name ?? "someone"}
          {root.resolvedAt && <> · {relativeTime(root.resolvedAt)}</>}
          <button
            type="button"
            aria-expanded
            onClick={() => setExpanded(false)}
            className="ml-auto hover:text-foreground"
          >
            Collapse
          </button>
        </div>
      )}
      <Comment comment={root} {...scope} replies={thread.replies.length} />
      {thread.replies.map((reply) => (
        <div key={reply.id} className="border-t">
          <Comment comment={reply} {...scope} replies={0} />
        </div>
      ))}
      <div className="flex items-start gap-2 border-t px-3 py-2">
        {replying ? (
          <div className="min-w-0 flex-1">
            <CommentBox
              workspaceId={scope.workspaceId}
              issueId={scope.issueId}
              label="Reply"
              placeholder={resolved ? "Reply to reopen the thread…" : "Leave a reply…"}
              submitLabel="Reply"
              autofocus
              onSubmit={async (body) => {
                setReplying(false);
                await createComment(scope.workspaceId, scope.issueId, body, root.id);
              }}
              onCancel={() => setReplying(false)}
            />
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setReplying(true)}
              className="min-w-0 flex-1 rounded-md px-1 py-1 text-left text-[13px] text-muted-foreground hover:text-foreground"
            >
              Leave a reply…
            </button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="shrink-0 gap-1.5 text-muted-foreground"
              onClick={toggleResolved}
            >
              <CircleCheck aria-hidden="true" />
              {resolved ? "Reopen" : "Resolve"}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

/** The first line or so of a comment, as plain text, for the folded thread. */
function plainText(doc: JSONContent, max = 120): string {
  const parts: string[] = [];
  const walk = (n: JSONContent) => {
    if (parts.join(" ").length > max) return;
    if (n.type === "text" && n.text) parts.push(n.text);
    else if (n.type === "mention") parts.push(`@${(n.attrs?.label as string) ?? ""}`);
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text || "Attachment";
}

function userName(id: string): string {
  return issuesStore.state.users.find((u) => u.id === id)?.name ?? "Someone";
}

function Comment({
  comment,
  workspaceId,
  issueId,
  viewerId,
  replies,
}: Scope & { comment: SyncedComment; replies: number }) {
  const author = useSelector(issuesStore, (s) => s.users.find((u) => u.id === comment.userId));
  const isAdmin = useSelector(issuesStore, (s) => {
    const role = s.users.find((u) => u.id === viewerId && u.workspaceId === workspaceId)?.role;
    return role === "owner" || role === "admin";
  });
  const reactions = useCommentReactions(comment.id, viewerId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mine = comment.userId === viewerId;
  const name = author?.name ?? "Someone";
  const react = (emoji: string) => void toggleCommentReaction(workspaceId, comment.id, emoji);
  const remove = async () => {
    setConfirming(false);
    await deleteComment(workspaceId, comment.id);
    toast("Comment deleted");
  };

  return (
    <article
      id={commentAnchor(comment.id)}
      aria-label={`Comment by ${name}`}
      className="group/comment px-3 py-2.5"
    >
      <header className="flex items-center gap-2 text-[13px]">
        {author ? (
          <UserHoverCard user={author}>
            <button type="button" className="flex items-center gap-2 font-medium hover:underline">
              <UserAvatar name={name} image={author.image} className="size-5" />
              {name}
            </button>
          </UserHoverCard>
        ) : (
          <>
            <UserAvatar name={name} className="size-5" />
            <span className="font-medium">{name}</span>
          </>
        )}
        <time
          dateTime={comment.createdAt}
          title={new Date(comment.createdAt).toLocaleString()}
          className="text-muted-foreground"
        >
          {relativeTime(comment.createdAt)}
        </time>
        {comment.editedAt && (
          <span
            className="text-[12px] text-muted-foreground"
            title={`Edited ${new Date(comment.editedAt).toLocaleString()}`}
          >
            (edited)
          </span>
        )}
        <div
          className={cn(
            "ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover/comment:opacity-100 focus-within:opacity-100",
            // Keep the bar visible while one of its menus is open.
            "has-[[data-state=open]]:opacity-100",
          )}
        >
          <EmojiPicker label="Add reaction" onPick={(e) => e.emoji && react(e.emoji)}>
            <IconButton label="Add reaction">
              <SmilePlus />
            </IconButton>
          </EmojiPicker>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Comment actions">
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {mine && (
                <DropdownMenuItem className="text-[13px]" onSelect={() => setEditing(true)}>
                  <Pencil aria-hidden="true" /> Edit
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="text-[13px]"
                onSelect={() => {
                  const url = new URL(window.location.href);
                  url.hash = commentAnchor(comment.id);
                  void navigator.clipboard?.writeText(url.toString());
                  toast("Link copied");
                }}
              >
                <Link2 aria-hidden="true" /> Copy link
              </DropdownMenuItem>
              {(mine || isAdmin) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    className="text-[13px]"
                    onSelect={() => (replies > 0 ? setConfirming(true) : void remove())}
                  >
                    <Trash2 aria-hidden="true" /> Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="mt-1 pl-7">
        {editing ? (
          <CommentBox
            workspaceId={workspaceId}
            issueId={issueId}
            initial={comment.body as JSONContent}
            label="Edit comment"
            placeholder="Edit comment…"
            submitLabel="Save"
            autofocus
            onSubmit={async (body) => {
              setEditing(false);
              await updateComment(workspaceId, comment.id, body);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <RichEditor
            content={comment.body as JSONContent}
            canEdit={false}
            workspaceId={workspaceId}
            issueId={issueId}
            label={`Comment by ${name}`}
            className="text-[14px] leading-relaxed text-foreground/90"
          />
        )}
        {reactions.length > 0 && (
          <div className="mt-1.5">
            <ReactionList
              groups={reactions}
              workspaceId={workspaceId}
              viewerId={viewerId}
              onToggle={react}
              size="sm"
            />
          </div>
        )}
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this thread?</DialogTitle>
            <DialogDescription>
              The comment and its {replies === 1 ? "reply" : `${replies} replies`} will be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}

function IconButton({ label, children, ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent [&_svg]:size-3.5"
      {...props}
    >
      {children}
    </button>
  );
}
