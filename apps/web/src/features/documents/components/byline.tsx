/**
 * The document's byline: a small "Created 3h ago" chip with the creator's avatar; hovering or
 * focusing it shows who owns the document, who created it and when, and the last edit.
 */
import type { SyncedDocument, SyncedUser } from "@clyra/domain";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@clyra/ui/components/hover-card";
import { relativeTime } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";

const stamp = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function Person({ user }: { user: SyncedUser | undefined }) {
  if (!user) return <span className="text-muted-foreground">Someone</span>;
  return (
    <span className="flex min-w-0 items-center gap-2 font-medium">
      <UserAvatar id={user.id} name={user.name} image={user.image} className="size-5" />
      <span className="truncate">{user.name}</span>
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-2 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2">{children}</dd>
    </div>
  );
}

export function DocumentByline({
  doc,
  ownerId,
  users,
}: {
  doc: SyncedDocument;
  /** Access lives on the tree's top page, so a sub-page shows that page's owner. */
  ownerId: string;
  users: SyncedUser[];
}) {
  const byId = (id: string | null) => users.find((u) => u.id === id);
  const creator = byId(doc.creatorId);
  return (
    <HoverCard openDelay={250} closeDelay={120}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className="mt-1 inline-flex h-7 items-center gap-1.5 rounded-full bg-muted/60 pr-2.5 pl-1 text-[12px] font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {creator ? (
            <UserAvatar
              id={creator.id}
              name={creator.name}
              image={creator.image}
              className="size-5"
            />
          ) : null}
          Created {relativeTime(doc.createdAt)}
          {doc.lastEditedAt && (
            <span className="font-normal text-muted-foreground">
              · Edited {relativeTime(doc.lastEditedAt)}
            </span>
          )}
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-[26rem] px-4 py-2 text-[13px]">
        <dl>
          <Row label="Owned by">
            <Person user={byId(ownerId)} />
          </Row>
          <Row label="Created by">
            <Person user={creator} />
            <span className="shrink-0 text-muted-foreground">{stamp(doc.createdAt)}</span>
          </Row>
          {doc.lastEditedAt && (
            <Row label="Last edited by">
              <Person user={byId(doc.lastEditedBy)} />
              <span className="shrink-0 text-muted-foreground">{stamp(doc.lastEditedAt)}</span>
            </Row>
          )}
        </dl>
      </HoverCardContent>
    </HoverCard>
  );
}
