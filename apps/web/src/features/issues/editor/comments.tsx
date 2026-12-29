import { issueIdentifier, type SyncedComment } from "@clyra/domain";
import { type JSONContent, jsonToMarkdown } from "@clyra/richtext";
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { useSelector } from "@tanstack/react-store";
import {
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleCheck,
  Copy,
  FileText,
  Link2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  RotateCcw,
  SmilePlus,
  SquarePen,
  SquarePlus,
  Trash2,
} from "lucide-react";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { copyText } from "#/shared/lib/clipboard.ts";
import { ReactionList } from "../components/reactions.tsx";
import { subIssueDefaults } from "../components/sub-issue-composer.tsx";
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
import { openCreateIssue } from "../ui-store.ts";
import { sendComment } from "./comment-send.ts";
import { EmojiPicker } from "./emoji-picker.tsx";
import { RichEditor, type RichEditorHandle } from "./rich-editor.tsx";

/** Comments on an issue, or on a document (DOC17). */
type Scope = { workspaceId: string; issueId?: string; documentId?: string; viewerId: string };

const targetOf = (s: { issueId?: string; documentId?: string }) =>
  s.documentId ? { documentId: s.documentId } : (s.issueId ?? "");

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
  issueId?: string;
  initial?: JSONContent;
  label: string;
  placeholder: string;
  submitLabel: string;
  autofocus?: boolean;
  /**
   * Saves the comment; rejects when the server refuses it. A new comment clears the box at once
   * and comes back into it on refusal (sendComment); an edit keeps its text.
   */
  onSubmit: (body: JSONContent) => Promise<void> | void;
  onCancel?: () => void;
}) {
  const editor = useRef<RichEditorHandle>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const [empty, setEmpty] = useState(!initial);
  const submit = () => {
    const body = editor.current?.getJSON();
    if (!body || editor.current?.isEmpty()) return;
    if (initial) {
      void onSubmit(body);
      return;
    }
    setEmpty(true);
    void sendComment(
      body,
      {
        // Once the box is gone (the page was left) there's nowhere to put the text back.
        isEmpty: () => mounted.current && Boolean(editor.current?.isEmpty()),
        clear: () => editor.current?.clear(),
        setContent: (b) => {
          editor.current?.setContent(b);
          setEmpty(false);
        },
      },
      onSubmit,
    ).then((refused) => {
      if (!refused) return;
      const why = refused.error instanceof Error ? refused.error.message : "Something went wrong";
      if (refused.restored) toast.error(`Comment not posted: ${why}`);
      else
        toast.error(`Comment not posted: ${why}`, {
          action: { label: "Copy text", onClick: () => void copyText(jsonToMarkdown(body)) },
        });
    });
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
export function CommentComposer({
  workspaceId,
  issueId,
  documentId,
  autofocus,
  onSubmit,
  onCancel,
  anchorText,
  id,
}: Omit<Scope, "viewerId"> & {
  autofocus?: boolean;
  /** Called once the comment is saved locally (an inline thread anchors its text then). */
  onSubmit?: () => void;
  onCancel?: () => void;
  anchorText?: string;
  /** Fixed id for the new thread, so its anchor can name it before the server confirms. */
  id?: string;
}) {
  return (
    <CommentBox
      workspaceId={workspaceId}
      issueId={issueId}
      label="Leave a comment"
      placeholder="Leave a comment… Type @ to mention"
      submitLabel="Comment"
      autofocus={autofocus}
      onCancel={onCancel}
      onSubmit={(body) => {
        const saved = createComment(workspaceId, targetOf({ issueId, documentId }), body, null, {
          id,
          anchorText,
        });
        onSubmit?.();
        return saved;
      }}
    />
  );
}

/**
 * A thread: its first comment, the replies, and a reply box that opens on demand. Any thread can
 * fold into one line; a resolved one folds by itself (who resolved it, and how it started) until
 * someone opens it, or follows a link to one of its comments.
 */
export function CommentThread({ thread, ...scope }: Scope & { thread: Thread }) {
  const [replying, setReplying] = useState(false);
  const { root } = thread;
  const resolved = Boolean(root.resolvedAt);
  // null follows the resolved state; a click pins the thread open or folded.
  const [pinned, setPinned] = useState<"open" | "folded" | null>(() =>
    [root, ...thread.replies].some((c) => window.location.hash === `#${commentAnchor(c.id)}`)
      ? "open"
      : null,
  );
  const folded = pinned ? pinned === "folded" : resolved;
  const resolver = useSelector(issuesStore, (s) =>
    root.resolvedById ? s.users.find((u) => u.id === root.resolvedById) : undefined,
  );
  const label = `Thread started by ${userName(root.userId)}`;
  const controls: ThreadControls = {
    resolved,
    toggleResolved: () => {
      setPinned(null);
      void resolveCommentThread(scope.workspaceId, root.id, !resolved);
    },
    collapse: () => setPinned("folded"),
  };
  const count = thread.replies.length;
  const replyCount = count > 0 && (
    <span className="shrink-0">
      · {count} {count === 1 ? "reply" : "replies"}
    </span>
  );

  if (folded)
    return (
      <section aria-label={label} className="rounded-lg border bg-subtle/40">
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setPinned("open")}
          className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-[13px] text-muted-foreground hover:text-foreground"
        >
          {resolved ? (
            <>
              <CircleCheck className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
              <span className="shrink-0">
                <span className="font-medium text-foreground">{resolver?.name ?? "Someone"}</span>{" "}
                resolved a thread
              </span>
            </>
          ) : (
            <span className="shrink-0 font-medium text-foreground">{userName(root.userId)}</span>
          )}
          <span className="min-w-0 truncate">· {plainText(root.body as JSONContent)}</span>
          {replyCount}
          <ChevronsUpDown className="ml-auto size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </section>
    );

  return (
    <section aria-label={label} className="rounded-lg border bg-card text-card-foreground">
      {resolved && (
        <div className="flex items-center gap-2 border-b bg-subtle/40 py-1 pr-1.5 pl-3 text-[12px] text-muted-foreground">
          <CircleCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
          <span className="min-w-0 truncate">
            Resolved by {resolver?.name ?? "someone"}
            {root.resolvedAt && <> · {relativeTime(root.resolvedAt)}</>}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="ml-auto h-6 text-[12px] text-muted-foreground"
            onClick={controls.toggleResolved}
          >
            Reopen
          </Button>
          <CollapseButton onClick={controls.collapse} />
        </div>
      )}
      <Comment
        comment={root}
        {...scope}
        replies={count}
        thread={controls}
        canCollapse={!resolved}
      />
      {thread.replies.map((reply) => (
        <div key={reply.id} className="border-t">
          <Comment comment={reply} {...scope} replies={0} thread={controls} />
        </div>
      ))}
      <div className="border-t px-3 py-2">
        {replying ? (
          <CommentBox
            workspaceId={scope.workspaceId}
            issueId={scope.issueId}
            label="Reply"
            placeholder={resolved ? "Reply to reopen the thread…" : "Leave a reply…"}
            submitLabel="Reply"
            autofocus
            onSubmit={async (body) => {
              // Closes once accepted: a refused reply comes back into the open box.
              await createComment(scope.workspaceId, targetOf(scope), body, root.id);
              setReplying(false);
            }}
            onCancel={() => setReplying(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setReplying(true)}
            className="w-full rounded-md px-1 py-1 text-left text-[13px] text-muted-foreground hover:text-foreground"
          >
            Leave a reply…
          </button>
        )}
      </div>
    </section>
  );
}

type ThreadControls = { resolved: boolean; toggleResolved: () => void; collapse: () => void };

function CollapseButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton label="Collapse thread" title={undefined} onClick={onClick}>
          <ChevronsDownUp />
        </IconButton>
      </TooltipTrigger>
      <TooltipContent>Collapse thread</TooltipContent>
    </Tooltip>
  );
}

/** The first line or so of a comment, as plain text, for the folded thread. */
function plainText(doc: JSONContent, max = 120, empty = "Attachment"): string {
  const parts: string[] = [];
  const walk = (n: JSONContent) => {
    if (parts.join(" ").length > max) return;
    if (n.type === "text" && n.text) parts.push(n.text);
    else if (n.type === "mention") parts.push(`@${(n.attrs?.label as string) ?? ""}`);
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text || empty;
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
  thread,
  canCollapse = false,
}: Scope & {
  comment: SyncedComment;
  replies: number;
  thread: ThreadControls;
  /** The first comment of an open thread carries the collapse button. */
  canCollapse?: boolean;
}) {
  const author = useSelector(issuesStore, (s) => s.users.find((u) => u.id === comment.userId));
  const isAdmin = useSelector(issuesStore, (s) => {
    const role = s.users.find((u) => u.id === viewerId && u.workspaceId === workspaceId)?.role;
    return role === "owner" || role === "admin";
  });
  const reactions = useCommentReactions(comment.id, viewerId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Set when a menu item opens the create dialog: the menu must not take focus back from it.
  const handingOff = useRef(false);
  const mine = comment.userId === viewerId;
  const name = author?.name ?? "Someone";
  const react = (emoji: string) => void toggleCommentReaction(workspaceId, comment.id, emoji);
  const issue = useSelector(issuesStore, (s) => s.issues.find((i) => i.id === issueId));
  const link = () => {
    const url = new URL(window.location.href);
    url.hash = commentAnchor(comment.id);
    return url.toString();
  };
  const copy = (text: string, what: string) => void copyText(text, `${what} copied`);
  // Like quoting it: "@author said in KEY-1 Title:" (linking back to the comment), then the
  // comment itself as a quote, mentions and formatting intact.
  const newIssue = (sub: boolean) => {
    if (!issue) return;
    handingOff.current = true;
    const body = comment.body as JSONContent;
    const key = issuesStore.state.teams.find((t) => t.id === issue.teamId)?.key ?? "?";
    const source = `${issueIdentifier(key, issue.number)} ${issue.title}`;
    const descriptionDoc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: comment.userId, label: name } },
            { type: "text", text: " said in " },
            { type: "text", text: source, marks: [{ type: "link", attrs: { href: link() } }] },
            { type: "text", text: ":" },
          ],
        },
        {
          type: "blockquote",
          content: body.content?.length ? body.content : [{ type: "paragraph" }],
        },
      ],
    };
    openCreateIssue({
      ...(sub
        ? { ...subIssueDefaults(issue), parentId: issue.id }
        : { teamId: issue.teamId, relatedIssueIds: [issue.id] }),
      title: plainText(body, 80, ""),
      descriptionDoc: descriptionDoc as Record<string, unknown>,
    });
  };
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
              <UserAvatar id={author.id} name={name} image={author.image} className="size-5" />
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
          {canCollapse && <CollapseButton onClick={thread.collapse} />}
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
            <DropdownMenuContent
              align="end"
              className="w-64"
              onCloseAutoFocus={(e) => {
                if (handingOff.current) e.preventDefault();
                handingOff.current = false;
              }}
            >
              {mine && (
                <>
                  <DropdownMenuItem className="text-[13px]" onSelect={() => setEditing(true)}>
                    <Pencil aria-hidden="true" /> Edit…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem className="text-[13px]" onSelect={thread.toggleResolved}>
                {thread.resolved ? (
                  <>
                    <RotateCcw aria-hidden="true" /> Reopen thread
                  </>
                ) : (
                  <>
                    <Check aria-hidden="true" /> Resolve thread
                  </>
                )}
              </DropdownMenuItem>
              {issueId && (
                <>
                  <DropdownMenuItem
                    className="text-[13px]"
                    disabled={!issue}
                    onSelect={() => newIssue(false)}
                  >
                    <SquarePen aria-hidden="true" /> New issue from comment…
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-[13px]"
                    disabled={!issue}
                    onSelect={() => newIssue(true)}
                  >
                    <SquarePlus aria-hidden="true" /> New sub-issue from comment…
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="text-[13px]">
                  <Copy aria-hidden="true" /> Copy
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-44">
                  <DropdownMenuItem className="text-[13px]" onSelect={() => copy(link(), "Link")}>
                    <Link2 aria-hidden="true" /> Copy link
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-[13px]"
                    onSelect={() =>
                      copy(jsonToMarkdown(comment.body as JSONContent).trim(), "Comment")
                    }
                  >
                    <FileText aria-hidden="true" /> Copy as Markdown
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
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
              // Closes once accepted, so a refused edit keeps its text in the box.
              await updateComment(workspaceId, comment.id, body);
              setEditing(false);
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
