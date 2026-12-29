/** The parts of the Share popover (DOC11): adding people, who has access, general access, place. */
import type { SyncedDocumentMember, SyncedTeam, SyncedUser } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { RowPreview } from "@clyra/ui/composition/picker";
import { Building2, Globe, Link2, Lock, Users } from "lucide-react";
import { UserCard } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";

export type Role = "editor" | "viewer";
export type LinkAccess = "none" | "view" | "edit";

/** A select that reads as text with a chevron, as in the rest of the popover. */
const GHOST_SELECT =
  "h-7 w-auto border-0 bg-transparent px-1.5 text-[13px] text-muted-foreground shadow-none hover:bg-accent hover:text-foreground dark:bg-transparent dark:hover:bg-accent";

function PlaceIcon({ place }: { place: string }) {
  const cls = "size-4 shrink-0";
  if (place === "workspace") return <Building2 className={cls} aria-hidden="true" />;
  if (place.startsWith("team:")) return <Users className={cls} aria-hidden="true" />;
  return <Lock className={cls} aria-hidden="true" />;
}

export function AddPeople({
  adding,
  onAddingChange,
  candidates,
  onAdd,
}: {
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  candidates: SyncedUser[];
  onAdd: (userId: string) => void;
}) {
  if (!adding)
    return (
      <button
        type="button"
        onClick={() => onAddingChange(true)}
        className="flex h-9 w-full items-center rounded-lg border bg-transparent px-3 text-left text-[14px] text-muted-foreground transition-colors outline-none hover:border-ring/50 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        Add people…
      </button>
    );
  return (
    <Command className="rounded-lg border">
      <CommandInput placeholder="Add people…" aria-label="Search people" autoFocus />
      <CommandList className="max-h-48">
        <CommandEmpty>No one found</CommandEmpty>
        <CommandGroup>
          {candidates.map((u) => {
            const value = `${u.name} ${u.username ?? ""}`.trim();
            return (
              <RowPreview
                key={u.id}
                value={value}
                preview={<UserCard user={u} />}
                className="p-0"
                onEscape={() => onAddingChange(false)}
              >
                <CommandItem
                  value={value}
                  onSelect={() => {
                    onAddingChange(false);
                    onAdd(u.id);
                  }}
                >
                  <UserAvatar id={u.id} name={u.name} image={u.image} />
                  <span className="truncate">{u.name}</span>
                  {u.role === "guest" && (
                    <span className="ml-auto text-[11px] text-muted-foreground">Guest</span>
                  )}
                </CommandItem>
              </RowPreview>
            );
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function PeopleWithAccess({
  owner,
  members,
  userById,
  canShare,
  onRoleChange,
}: {
  owner: SyncedUser | undefined;
  members: SyncedDocumentMember[];
  userById: Map<string, SyncedUser>;
  canShare: boolean;
  /** `null` removes the person. */
  onRoleChange: (principalId: string, role: Role | null) => void;
}) {
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] text-muted-foreground">People with access</h3>
      <ul aria-label="People with access" className="space-y-0.5">
        {owner && (
          <li className="flex h-8 items-center gap-2.5 text-[14px]">
            <UserAvatar id={owner.id} name={owner.name} image={owner.image} />
            <span className="min-w-0 flex-1 truncate font-medium">{owner.name}</span>
            <span className="pr-1 text-[13px] text-muted-foreground">Owner</span>
          </li>
        )}
        {members.map((m) => {
          const u = userById.get(m.principalId);
          const name = u?.name ?? "Someone";
          return (
            <li key={m.id} className="flex h-8 items-center gap-2.5 text-[14px]">
              <UserAvatar id={m.principalId} name={name} image={u?.image} />
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              {canShare ? (
                <Select
                  value={m.role}
                  onValueChange={(v) =>
                    onRoleChange(m.principalId, v === "remove" ? null : (v as Role))
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className={GHOST_SELECT}
                    aria-label={`Access for ${name}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="editor">Can edit</SelectItem>
                    <SelectItem value="viewer">Can view</SelectItem>
                    <SelectSeparator />
                    <SelectItem value="remove">Remove</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <span className="pr-1 text-[13px] text-muted-foreground">
                  {m.role === "editor" ? "Can edit" : "Can view"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function GeneralAccess({
  linkAccess,
  linkDisabled,
  linkHint,
  onLinkAccess,
  published,
  publishDisabled,
  publishHint,
  onPublishChange,
}: {
  linkAccess: LinkAccess;
  linkDisabled: boolean;
  linkHint: string | null;
  onLinkAccess: (access: LinkAccess) => void;
  published: boolean;
  publishDisabled: boolean;
  publishHint: string;
  onPublishChange: (publish: boolean) => void;
}) {
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] text-muted-foreground">General access</h3>
      <div className="flex h-8 items-center gap-2.5 text-[14px]">
        <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium">
          Anyone in the workspace with the link
        </span>
        <Select
          value={linkAccess}
          disabled={linkDisabled}
          onValueChange={(v) => onLinkAccess(v as LinkAccess)}
        >
          <SelectTrigger size="sm" className={GHOST_SELECT} aria-label="General access">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="none">No access</SelectItem>
            <SelectItem value="view">Can view</SelectItem>
            <SelectItem value="edit">Can edit</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {linkHint && (
        <p className="mb-1 pl-6.5 text-[12px] text-amber-600 dark:text-amber-400">{linkHint}</p>
      )}
      <div className="flex h-8 items-center gap-2.5 text-[14px]">
        <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium">Anyone on the web with the link</span>
        <Select
          value={published ? "view" : "none"}
          disabled={publishDisabled}
          onValueChange={(v) => onPublishChange(v === "view")}
        >
          <SelectTrigger size="sm" className={GHOST_SELECT} aria-label="Public access">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="none">No access</SelectItem>
            <SelectItem value="view">Can view</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="pl-6.5 text-[12px] text-muted-foreground">{publishHint}</p>
    </section>
  );
}

export function PlaceFooter({
  place,
  label,
  canMove,
  viewerRole,
  workspaceName,
  myTeams,
  onPick,
  onCopyLink,
}: {
  place: string;
  label: string;
  canMove: boolean;
  viewerRole: string;
  workspaceName: string;
  myTeams: SyncedTeam[];
  onPick: (place: string) => void;
  onCopyLink: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
      <Select value={place} disabled={!canMove} onValueChange={(v) => v !== place && onPick(v)}>
        <SelectTrigger
          size="sm"
          className={`${GHOST_SELECT} max-w-56 gap-2`}
          aria-label="Document location"
        >
          <PlaceIcon place={place} />
          <SelectValue>{label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem value="personal">Private documents</SelectItem>
          {viewerRole !== "guest" && <SelectItem value="workspace">{workspaceName}</SelectItem>}
          {myTeams.map((t) => (
            <SelectItem key={t.id} value={`team:${t.id}`}>
              {t.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-muted-foreground hover:text-foreground"
        onClick={onCopyLink}
      >
        <Link2 className="size-4" aria-hidden="true" />
        Copy link
      </Button>
    </div>
  );
}

export function PublishDialog({
  open,
  onOpenChange,
  title,
  onPublish,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onPublish: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Publish to the web?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-1">
              <p>
                Anyone with the link will be able to read “{title || "Untitled"}” and its pages
                without signing in.
              </p>
              <p>Comments, people and other workspace data stay private.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={onPublish}>Publish</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MoveDialog({
  label,
  lines,
  onCancel,
  onMove,
}: {
  /** The place being moved to; `null` keeps the dialog closed. */
  label: string | null;
  lines: string[];
  onCancel: () => void;
  onMove: () => void;
}) {
  return (
    <Dialog open={label !== null} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to {label ?? ""}?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-1">
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onMove}>Move</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
