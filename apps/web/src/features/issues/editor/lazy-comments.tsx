import { useSelector } from "@tanstack/react-store";
import { useEffect, useState } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { CommentThread as Thread } from "../data/hooks.ts";
import { issuesStore } from "../data/store.ts";
import { relativeTime } from "../lib/format.ts";

type CommentsModule = typeof import("./comments.tsx");

// The comment editor shares the description editor's code (Tiptap and friends), loaded on demand.
// Only a successful import is cached, so an offline failure is retried later.
let loading: Promise<CommentsModule> | null = null;
function loadComments(): Promise<CommentsModule> {
  loading ??= import("./comments.tsx").catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

function useCommentsModule(): CommentsModule | null {
  const [mod, setMod] = useState<CommentsModule | null>(null);
  useEffect(() => {
    let cancelled = false;
    const attempt = () =>
      loadComments().then(
        (m) => !cancelled && setMod(m),
        () => {},
      );
    void attempt();
    window.addEventListener("online", attempt);
    return () => {
      cancelled = true;
      window.removeEventListener("online", attempt);
    };
  }, []);
  return mod;
}

/** Comments on an issue, or on a document (DOC17). */
type Scope = { workspaceId: string; issueId?: string; documentId?: string; viewerId: string };

/** Plain text of a rich text document, for the moment before the editor loads. */
function plainText(node: unknown): string {
  const n = node as {
    type?: string;
    text?: string;
    attrs?: { label?: string };
    content?: unknown[];
  };
  if (n.type === "text") return n.text ?? "";
  if (n.type === "mention") return `@${n.attrs?.label ?? "someone"}`;
  const inner = (n.content ?? []).map(plainText);
  return n.type === "doc" ? inner.join("\n") : inner.join("");
}

function FallbackComment({
  userId,
  body,
  createdAt,
}: {
  userId: string;
  body: unknown;
  createdAt: string;
}) {
  const author = useSelector(issuesStore, (s) => s.users.find((u) => u.id === userId));
  const name = author?.name ?? "Someone";
  return (
    <article aria-label={`Comment by ${name}`} className="px-3 py-2.5">
      <header className="flex items-center gap-2 text-[13px]">
        <UserAvatar id={author?.id} name={name} image={author?.image} className="size-5" />
        <span className="font-medium">{name}</span>
        <time dateTime={createdAt} className="text-muted-foreground">
          {relativeTime(createdAt)}
        </time>
      </header>
      <p className="mt-1 whitespace-pre-wrap pl-7 text-[14px] leading-relaxed text-foreground/90">
        {plainText(body)}
      </p>
    </article>
  );
}

export function LazyCommentThread(props: Scope & { thread: Thread }) {
  const mod = useCommentsModule();
  if (mod) return <mod.CommentThread {...props} />;
  // A resolved thread stays folded while the editor loads, as it will be once it has.
  if (props.thread.root.resolvedAt)
    return (
      <section
        className="rounded-lg border bg-subtle/40 px-3 py-2 text-[13px] text-muted-foreground"
        aria-busy="true"
      >
        Resolved thread · {plainText(props.thread.root.body).slice(0, 120)}
      </section>
    );
  return (
    <section className="rounded-lg border bg-card" aria-busy="true">
      {[props.thread.root, ...props.thread.replies].map((c, i) => (
        <div key={c.id} className={i > 0 ? "border-t" : undefined}>
          <FallbackComment userId={c.userId} body={c.body} createdAt={c.createdAt} />
        </div>
      ))}
    </section>
  );
}

export function LazyCommentComposer(props: Parameters<CommentsModule["CommentComposer"]>[0]) {
  const mod = useCommentsModule();
  if (mod) return <mod.CommentComposer {...props} />;
  return (
    <div
      aria-busy="true"
      className="rounded-lg border px-3 py-2.5 text-[14px] text-muted-foreground/70 shadow-xs"
    >
      Leave a comment…
    </div>
  );
}
