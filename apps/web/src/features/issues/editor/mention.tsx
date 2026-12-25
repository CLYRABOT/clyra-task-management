import { documentSlug, type SyncedDocument, type SyncedUser } from "@clyra/domain";
import { useRouter } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import type { MentionNodeAttrs, MentionOptions } from "@tiptap/extension-mention";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { FileText, Lock } from "lucide-react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { UserHoverCard } from "../components/user-hover-card.tsx";
import { issuesStore } from "../data/store.ts";
import { assignableUsers } from "../lib/assignable.ts";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

type MemberChoice = ListItem & { kind: "user"; label: string };
type DocumentChoice = ListItem & { kind: "document"; label: string; href: string };
type Choice = MemberChoice | DocumentChoice;

const LIMIT = 8;
const DOCUMENT_LIMIT = 5;

/** Documents whose title contains the query, title-prefix matches first, then the latest edited. */
export function searchDocuments(
  docs: SyncedDocument[],
  query: string,
  limit = DOCUMENT_LIMIT,
): SyncedDocument[] {
  const q = query.trim().toLowerCase();
  const live = docs.filter((d) => !d.deletedAt && d.title.toLowerCase().includes(q));
  const rank = (d: SyncedDocument) => (q && d.title.toLowerCase().startsWith(q) ? 0 : 1);
  return live
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** Members whose name or display name contains the query; names starting with it come first. */
export function searchMembers(users: SyncedUser[], query: string, limit = LIMIT): SyncedUser[] {
  const q = query.trim().toLowerCase();
  const starts: SyncedUser[] = [];
  const contains: SyncedUser[] = [];
  for (const u of users) {
    if (u.status === "suspended") continue;
    const names = [u.name, u.displayName].map((n) => n.toLowerCase());
    if (!q || names.some((n) => n.startsWith(q) || n.split(/\s+/).some((w) => w.startsWith(q))))
      starts.push(u);
    else if (names.some((n) => n.includes(q))) contains.push(u);
  }
  const byName = (a: SyncedUser, b: SyncedUser) => a.name.localeCompare(b.name);
  return [...starts.sort(byName), ...contains.sort(byName)].slice(0, limit);
}

/**
 * `@ada` → picker of workspace members, then documents (DOC14); Enter inserts a mention or a
 * document link. On an issue it offers only people who can see the issue's team, so nobody is
 * pinged about a private team they can't open. Documents come from the replica, which holds only
 * the ones the writer can open.
 */
export function mentionSuggestion(
  workspaceId: string,
  issueId?: string,
  workspaceKey?: string,
): MentionOptions["suggestion"] {
  return {
    char: "@",
    allowSpaces: true,
    items: ({ query }) => {
      const state = issuesStore.state;
      const teamId = issueId ? state.issues.find((i) => i.id === issueId)?.teamId : undefined;
      const users = assignableUsers(
        state.users.filter((u) => u.workspaceId === workspaceId),
        state.teams.find((t) => t.id === teamId),
        state.teamMembers,
      );
      const people = searchMembers(users, query).map(
        (u): Choice => ({
          kind: "user",
          id: u.id,
          label: u.name,
          title: u.name,
          group: "people",
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-5" />,
        }),
      );
      if (!workspaceKey) return people;
      const docs = searchDocuments(
        state.documents.filter((d) => d.workspaceId === workspaceId),
        query,
      ).map(
        (d): Choice => ({
          kind: "document",
          id: d.id,
          label: d.title || "Untitled",
          title: d.title || "Untitled",
          href: `/${workspaceKey}/document/${documentSlug(d)}`,
          group: "documents",
          icon: d.icon ? (
            <span className="text-[14px] leading-none">{d.icon}</span>
          ) : (
            <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
          ),
        }),
      );
      return [...people, ...docs];
    },
    command: ({ editor, range, props }) => {
      const choice = props as unknown as Choice;
      const node =
        choice.kind === "document"
          ? {
              type: "documentMention",
              attrs: { id: choice.id, label: choice.label, href: choice.href },
            }
          : { type: "mention", attrs: { id: choice.id, label: choice.label } };
      editor
        .chain()
        .focus()
        .insertContentAt(range, [node, { type: "text", text: " " }])
        .run();
    },
    render: listRenderer<Choice>(
      "Mention someone or a document",
      "Nothing found",
    ) as unknown as MentionOptions["suggestion"]["render"],
  };
}

/** A mention, showing the member's current name (the stored label is the name when mentioned). */
export function MentionView({ node }: ReactNodeViewProps) {
  const attrs = node.attrs as MentionNodeAttrs;
  const user = useSelector(issuesStore, (s) => s.users.find((u) => u.id === attrs.id));
  const label = <>@{user?.name ?? attrs.label ?? "someone"}</>;
  return (
    <NodeViewWrapper as="span" className="mention" data-type="mention" data-id={attrs.id}>
      {user ? (
        <UserHoverCard user={user} side="bottom">
          <span>{label}</span>
        </UserHoverCard>
      ) : (
        label
      )}
    </NodeViewWrapper>
  );
}

/**
 * A document link (DOC14). People who can open the document see its current title and icon; for
 * everyone else it's a locked "Private document", so the stored title isn't shown to them.
 */
export function DocumentMentionView({ node }: ReactNodeViewProps) {
  const attrs = node.attrs as { id: string | null; label: string; href: string | null };
  const doc = useSelector(issuesStore, (s) =>
    s.documents.find((d) => d.id === attrs.id && !d.deletedAt),
  );
  const router = useRouter();
  if (!doc)
    return (
      <NodeViewWrapper
        as="span"
        className="document-mention text-muted-foreground"
        data-id={attrs.id}
      >
        <Lock className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />
        Private document
      </NodeViewWrapper>
    );
  const href = attrs.href ? attrs.href.replace(/[^/]+$/, documentSlug(doc)) : null;
  return (
    <NodeViewWrapper as="span" className="document-mention" data-id={doc.id}>
      <a
        href={href ?? undefined}
        className="font-medium underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground"
        onClick={(e) => {
          if (!href || e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          router.history.push(href);
        }}
      >
        {doc.icon ? (
          <span className="mr-0.5">{doc.icon}</span>
        ) : (
          <FileText className="mr-0.5 inline size-3.5 align-[-2px]" aria-hidden="true" />
        )}
        {doc.title || "Untitled"}
      </a>
    </NodeViewWrapper>
  );
}
