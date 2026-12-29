import {
  documentSlug,
  type SyncedDocument,
  type SyncedIssue,
  type SyncedUser,
} from "@clyra/domain";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@clyra/ui/components/hover-card";
import { useRouter } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import type { MentionNodeAttrs, MentionOptions } from "@tiptap/extension-mention";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { FileText, Lock, PenLine, Target } from "lucide-react";
import type { ReactNode } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { StateIcon, TeamIcon } from "../components/bits.tsx";
import { ProjectIcon } from "../components/project-bits.tsx";
import { UserCard, UserHoverCard } from "../components/user-hover-card.tsx";
import { useIssue } from "../data/hooks.ts";
import { issuesStore } from "../data/store.ts";
import { assignableUsers } from "../lib/assignable.ts";
import {
  type EntityKind,
  looksLikeIdentifier,
  searchByName,
  searchIssues,
} from "./entity-search.ts";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

type MemberChoice = ListItem & { kind: "user"; label: string };
type DocumentChoice = ListItem & { kind: "document"; label: string; href: string };
type EntityChoice = ListItem & { kind: EntityKind; label: string; href: string };
type TeamChoice = ListItem & { kind: "team"; label: string };
type Choice = MemberChoice | DocumentChoice | EntityChoice | TeamChoice;

const LIMIT = 8;
const DOCUMENT_LIMIT = 5;
const PEOPLE = 6;
const ISSUES = 5;
const PROJECTS = 4;
const INITIATIVES = 3;
const TEAMS = 3;

const docIcon = (d: Pick<SyncedDocument, "icon">) =>
  d.icon ? (
    <span className="text-[14px] leading-none">{d.icon}</span>
  ) : (
    <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
  );

/** The node a picked choice becomes. */
export function choiceNode(choice: { kind: string; id: string; label: string; href?: string }) {
  if (choice.kind === "document")
    return {
      type: "documentMention",
      attrs: { id: choice.id, label: choice.label, href: choice.href },
    };
  if (choice.kind === "user")
    return { type: "mention", attrs: { id: choice.id, label: choice.label } };
  return {
    type: "entityMention",
    attrs: { kind: choice.kind, id: choice.id, label: choice.label, href: choice.href },
  };
}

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
 * `@` → one picker for everything in the workspace: people (and teams, which open to their
 * members), issues, projects, initiatives and documents (DOC14). On an issue it offers only people
 * who can see the issue's team, so nobody is pinged about a private team they can't open.
 * Everything else comes from the replica, which holds only what the writer can open. A query that
 * reads like an issue identifier (`eng-4`) puts issues first.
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
      const person = (u: SyncedUser, group = "people"): Choice => ({
        kind: "user",
        id: u.id,
        label: u.name,
        title: u.name,
        group,
        heading: group === "people" ? "Users" : undefined,
        icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-5" />,
        preview: <UserCard user={u} />,
      });
      const people = searchMembers(users, query, workspaceKey ? PEOPLE : LIMIT).map((u) =>
        person(u),
      );
      if (!workspaceKey) return people;

      const teams = state.teams.filter((t) => t.workspaceId === workspaceId && !t.retiredAt);
      const teamsById = new Map(teams.map((t) => [t.id, t]));
      const allowed = new Set(users.map((u) => u.id));
      const teamRows = (query.trim() ? searchByName(teams, query, TEAMS) : []).flatMap(
        (t): Choice[] => {
          const ids = new Set(
            state.teamMembers.filter((m) => m.teamId === t.id).map((m) => m.principalId),
          );
          const members = users.filter((u) => ids.has(u.id) && allowed.has(u.id));
          if (members.length === 0) return [];
          return [
            {
              kind: "team",
              id: t.id,
              label: t.name,
              title: t.name,
              detail: "Team:",
              group: "people",
              heading: "Users",
              icon: <TeamIcon team={t} />,
              children: searchMembers(members, "", 50).map((u) => person(u, `team:${t.id}`)),
            },
          ];
        },
      );

      const states = state.states;
      const issues = searchIssues(
        state.issues.filter((i) => i.workspaceId === workspaceId),
        teamsById,
        query,
        ISSUES,
      ).map(
        ({ issue, identifier }): Choice => ({
          kind: "issue",
          id: issue.id,
          label: identifier,
          title: issue.title,
          detail: identifier,
          href: `/${workspaceKey}/issue/${identifier}`,
          group: "issues",
          heading: "Issues",
          icon: <StateIcon state={states.find((s) => s.id === issue.stateId)} states={states} />,
        }),
      );
      const projects = (
        query.trim()
          ? searchByName(
              state.projects.filter((p) => p.workspaceId === workspaceId),
              query,
              PROJECTS,
            )
          : []
      ).map(
        (p): Choice => ({
          kind: "project",
          id: p.id,
          label: p.name,
          title: p.name,
          href: `/${workspaceKey}/project/${p.id}`,
          group: "projects",
          heading: "Projects",
          icon: <ProjectIcon project={p} />,
        }),
      );
      const initiatives = (
        query.trim()
          ? searchByName(
              state.initiatives.filter((i) => i.workspaceId === workspaceId),
              query,
              INITIATIVES,
            )
          : []
      ).map(
        (i): Choice => ({
          kind: "initiative",
          id: i.id,
          label: i.name,
          title: i.name,
          href: `/${workspaceKey}/initiative/${i.id}`,
          group: "initiatives",
          heading: "Initiatives",
          icon: i.icon ? (
            <ProjectIcon project={i} />
          ) : (
            <Target className="size-4" style={{ color: i.color ?? undefined }} aria-hidden="true" />
          ),
        }),
      );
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
          heading: "Documents",
          icon: docIcon(d),
        }),
      );
      const users_ = [...people, ...teamRows];
      return looksLikeIdentifier(query, teams) && issues.length > 0
        ? [...issues, ...users_, ...projects, ...initiatives, ...docs]
        : [...users_, ...issues, ...projects, ...initiatives, ...docs];
    },
    command: ({ editor, range, props }) => {
      const node = choiceNode(props as unknown as Choice);
      editor
        .chain()
        .focus()
        .insertContentAt(range, [node, { type: "text", text: " " }])
        .run();
    },
    render: listRenderer<Choice>(
      "Mention someone or something",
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

/** A bordered chip, like a small card in the text: documents, issues, projects, initiatives. */
const CHIP =
  "inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/40 px-1.5 align-[-2px] text-[0.94em] leading-[1.5] font-medium text-foreground no-underline transition-colors hover:bg-accent";

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function ChipLink({
  href,
  label,
  children,
}: {
  href: string | null;
  label: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <a
      href={href ?? undefined}
      aria-label={label}
      className={CHIP}
      onClick={(e) => {
        if (!href || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        router.history.push(href);
      }}
    >
      {children}
    </a>
  );
}

function ChipHover({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <HoverCard openDelay={350} closeDelay={120}>
      <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="w-80 p-0 text-[13px]">
        {children}
      </HoverCardContent>
    </HoverCard>
  );
}

function LockedChip({ id, label }: { id: string | null; label: string }) {
  return (
    <NodeViewWrapper as="span" className="text-muted-foreground" data-id={id}>
      <span className={`${CHIP} pointer-events-none text-muted-foreground`}>
        <Lock className="size-3.5" aria-hidden="true" />
        {label}
      </span>
    </NodeViewWrapper>
  );
}

/**
 * A document link (DOC14). People who can open the document see its current title and icon, and
 * on hover when and by whom it was last edited; for everyone else it's a locked "Private
 * document", so the stored title isn't shown to them.
 */
export function DocumentMentionView({ node }: ReactNodeViewProps) {
  const attrs = node.attrs as { id: string | null; label: string; href: string | null };
  const doc = useSelector(issuesStore, (s) =>
    s.documents.find((d) => d.id === attrs.id && !d.deletedAt),
  );
  const editorName = useSelector(
    issuesStore,
    (s) => s.users.find((u) => u.id === (doc?.lastEditedBy ?? doc?.creatorId))?.name,
  );
  if (!doc) return <LockedChip id={attrs.id} label="Private document" />;
  const href = attrs.href ? attrs.href.replace(/[^/]+$/, documentSlug(doc)) : null;
  const title = doc.title || "Untitled";
  const edited = doc.lastEditedAt ?? doc.updatedAt;
  return (
    <NodeViewWrapper as="span" className="document-mention" data-id={doc.id}>
      <ChipHover
        trigger={
          <ChipLink href={href} label={title}>
            {docIcon(doc)}
            <span className="truncate">{title}</span>
          </ChipLink>
        }
      >
        <div className="flex items-center gap-2 px-3 py-2.5 font-medium">
          {docIcon(doc)}
          <span className="truncate">{title}</span>
        </div>
        <div className="flex items-center gap-2 border-t px-3 py-2.5 text-muted-foreground">
          <PenLine className="size-4" aria-hidden="true" />
          <span>
            Last edited {shortDate(edited)}
            {editorName && (
              <>
                {" "}
                by <span className="font-medium text-foreground">{editorName}</span>
              </>
            )}
          </span>
        </div>
      </ChipHover>
    </NodeViewWrapper>
  );
}

/**
 * An issue, project or initiative link, from the `@` picker or a pasted URL. It shows the live
 * title and status; someone who can't see the target gets a locked chip with the identifier of
 * an issue at most, never a title or a name.
 */
export function EntityMentionView({ node }: ReactNodeViewProps) {
  const attrs = node.attrs as EntityAttrs;
  // The issue through its own row: the chip wakes when that issue changes, not on every edit.
  const issue = useIssue(attrs.kind === "issue" ? attrs.id : null);
  const target = useSelector(issuesStore, (s) => mentionTarget(s, attrs, issue));
  const workspaceKey = attrs.href?.split("/")[1] ?? "";

  if (!target) return <LockedChip id={attrs.id} label={lockedLabel(attrs)} />;
  if (target.kind === "issue")
    return (
      <IssueMentionChip target={target} fallbackLabel={attrs.label} workspaceKey={workspaceKey} />
    );
  return <ItemMentionChip target={target} workspaceKey={workspaceKey} />;
}

type EntityAttrs = {
  kind: EntityKind;
  id: string | null;
  label: string;
  href: string | null;
};

function mentionTarget(
  s: typeof issuesStore.state,
  attrs: EntityAttrs,
  issue: SyncedIssue | undefined,
) {
  if (attrs.kind === "issue") {
    if (!issue) return null;
    const team = s.teams.find((t) => t.id === issue.teamId);
    const state = s.states.find((st) => st.id === issue.stateId);
    return { kind: "issue" as const, issue, team, state, states: s.states };
  }
  if (attrs.kind === "project") {
    const project = s.projects.find((p) => p.id === attrs.id);
    return project ? { kind: "project" as const, project } : null;
  }
  const initiative = s.initiatives.find((i) => i.id === attrs.id);
  return initiative ? { kind: "initiative" as const, initiative } : null;
}

type MentionTarget = NonNullable<ReturnType<typeof mentionTarget>>;

/** What a locked chip says: an issue keeps its identifier, anything else only its kind. */
function lockedLabel(attrs: EntityAttrs): string {
  if (attrs.kind === "issue") return attrs.label || "Private issue";
  if (attrs.kind === "project") return "Private project";
  return "Private initiative";
}

function IssueMentionChip({
  target: { issue, team, state, states },
  fallbackLabel,
  workspaceKey,
}: {
  target: Extract<MentionTarget, { kind: "issue" }>;
  fallbackLabel: string;
  workspaceKey: string;
}) {
  const identifier = team ? `${team.key}-${issue.number}` : fallbackLabel;
  const icon = <StateIcon state={state} states={states} className="size-3.5" />;
  return (
    <NodeViewWrapper as="span" data-id={issue.id}>
      <ChipHover
        trigger={
          <ChipLink
            href={`/${workspaceKey}/issue/${identifier}`}
            label={`${identifier} ${issue.title}`}
          >
            {icon}
            <span className="text-muted-foreground">{identifier}</span>
            <span className="truncate">{issue.title}</span>
          </ChipLink>
        }
      >
        <div className="space-y-1 px-3 py-2.5">
          <p className="text-[12px] text-muted-foreground">{identifier}</p>
          <p className="font-medium">{issue.title}</p>
        </div>
        {state && (
          <div className="flex items-center gap-2 border-t px-3 py-2.5 text-muted-foreground">
            {icon}
            {state.name}
          </div>
        )}
      </ChipHover>
    </NodeViewWrapper>
  );
}

function ItemMentionChip({
  target,
  workspaceKey,
}: {
  target: Exclude<MentionTarget, { kind: "issue" }>;
  workspaceKey: string;
}) {
  const item = target.kind === "project" ? target.project : target.initiative;
  const icon =
    target.kind === "project" || item.icon ? (
      <ProjectIcon project={item} className="size-3.5" />
    ) : (
      <Target className="size-3.5" style={{ color: item.color ?? undefined }} aria-hidden="true" />
    );
  return (
    <NodeViewWrapper as="span" data-id={item.id}>
      <ChipLink href={`/${workspaceKey}/${target.kind}/${item.id}`} label={item.name}>
        {icon}
        <span className="truncate">{item.name}</span>
      </ChipLink>
    </NodeViewWrapper>
  );
}
