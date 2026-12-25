import type { SyncedUser } from "@clyra/domain";
import { useSelector } from "@tanstack/react-store";
import type { MentionNodeAttrs, MentionOptions } from "@tiptap/extension-mention";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { UserHoverCard } from "../components/user-hover-card.tsx";
import { issuesStore } from "../data/store.ts";
import { assignableUsers } from "../lib/assignable.ts";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

type MemberChoice = ListItem & { label: string };

const LIMIT = 8;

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
 * `@ada` → picker of workspace members; Enter inserts a mention. On an issue it offers only people
 * who can see the issue's team, so nobody is pinged about a private team they can't open.
 */
export function mentionSuggestion(
  workspaceId: string,
  issueId?: string,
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
      return searchMembers(users, query).map(
        (u): MemberChoice => ({
          id: u.id,
          label: u.name,
          title: u.name,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-5" />,
        }),
      );
    },
    command: ({ editor, range, props }) => {
      const choice = props as unknown as MemberChoice;
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          { type: "mention", attrs: { id: choice.id, label: choice.label } },
          { type: "text", text: " " },
        ])
        .run();
    },
    render: listRenderer<MemberChoice>(
      "Mention someone",
      "No one found",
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
