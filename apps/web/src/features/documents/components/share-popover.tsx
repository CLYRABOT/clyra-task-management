/**
 * The Share popover (DOC11): people with direct access and their roles, general (link) access,
 * where the tree lives, and Copy link. Sharing is set on the tree's root; a page links there.
 */
import {
  canPublishUnder,
  type DocumentPlace,
  publishPolicyFor,
  type SyncedDocument,
  type SyncedTeam,
  type SyncedUser,
} from "@clyra/domain";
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
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { RowPreview } from "@clyra/ui/composition/picker";
import { Link } from "@tanstack/react-router";
import { Building2, Globe, Link2, Lock, LockOpen, Users } from "lucide-react";
import { useState } from "react";
import {
  moveDocument,
  publishDocument,
  setDocumentLinkAccess,
  shareDocument,
  UserCard,
  unpublishDocument,
  useDocumentMembers,
  useIssue,
  useTeamPermissions,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { documentPath } from "../model/link.ts";

type Role = "editor" | "viewer";

/** A select that reads as text with a chevron, as in the rest of the popover. */
const GHOST_SELECT =
  "h-7 w-auto border-0 bg-transparent px-1.5 text-[13px] text-muted-foreground shadow-none hover:bg-accent hover:text-foreground dark:bg-transparent dark:hover:bg-accent";

function PlaceIcon({ place }: { place: string }) {
  const cls = "size-4 shrink-0";
  if (place === "workspace") return <Building2 className={cls} aria-hidden="true" />;
  if (place.startsWith("team:")) return <Users className={cls} aria-hidden="true" />;
  return <Lock className={cls} aria-hidden="true" />;
}

const placeKey = (d: SyncedDocument) => (d.container === "team" ? `team:${d.teamId}` : d.container);

function placeFromKey(key: string): DocumentPlace | null {
  if (key === "personal" || key === "workspace") return { container: key };
  if (key.startsWith("team:")) return { container: "team", teamId: key.slice(5) };
  return null;
}

export function SharePopover({
  workspaceId,
  workspaceKey,
  workspaceName,
  doc,
  root,
  viewerId,
  viewerRole,
  canEdit,
  users,
  teams,
  myTeams,
  onCopyLink,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  workspaceKey: string;
  workspaceName: string;
  doc: SyncedDocument;
  root: SyncedDocument;
  viewerId: string;
  viewerRole: string;
  canEdit: boolean;
  users: SyncedUser[];
  teams: SyncedTeam[];
  myTeams: SyncedTeam[];
  onCopyLink: () => void;
  /** Controlled open state, so the page's menu can open it too (Share…). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const members = useDocumentMembers(workspaceId).filter((m) => m.documentId === root.id);
  const [adding, setAdding] = useState(false);
  const [pendingPlace, setPendingPlace] = useState<string | null>(null);
  const isOwner = root.ownerId === viewerId;
  // Guests can't change sharing on documents they don't own.
  const canShare = canEdit && (viewerRole !== "guest" || isOwner);
  const [confirmPublish, setConfirmPublish] = useState(false);
  // Publishing (DOC20/21): the workspace policy, and whether every member can see the tree.
  // Project and issue documents are checked by the server; it explains a refusal.
  const { features } = useCurrentWorkspace();
  const policy = publishPolicyFor(features, root.container);
  const teamOf = teams.find((t) => t.id === root.teamId);
  const unpublishable =
    root.container === "personal"
      ? "Move it to a team or the workspace to publish it."
      : root.container === "team" && teamOf?.private
        ? "Documents in a private team can't be published."
        : null;
  const canPublish = !unpublishable && canPublishUnder(policy, viewerRole, canShare);
  const published = root.publicAccess === "view";
  const paused = published && (policy === "nobody" || unpublishable !== null);
  const publishHint = paused
    ? "Paused: the link won't work until publishing is allowed again."
    : published
      ? "Anyone with the link can view this document and its pages, without signing in."
      : (unpublishable ??
        (policy === "nobody"
          ? "Publishing is turned off in Settings → Document sharing."
          : policy === "admins" && !canPublish
            ? "Only workspace admins can publish this document."
            : "Not public."));
  // The team's link policy (DOC12), for team and issue documents.
  const linkIssue = useIssue(root.container === "issue" ? root.issueId : null);
  const linkTeam =
    root.container === "team"
      ? teamOf
      : root.container === "issue"
        ? teams.find((t) => t.id === linkIssue?.teamId)
        : undefined;
  const linkTeamCan = useTeamPermissions(linkTeam, viewerRole);
  const linksOff = linkTeam ? !linkTeam.docLinkSharing : false;
  const linkLocked = linkTeam?.docLinkSharers === "owners" && !linkTeamCan.manage;
  const linkHint = linksOff
    ? `${linkTeam?.name ?? "This team"} has turned off sharing documents by link, so this link doesn't work for people outside the team.`
    : linkLocked
      ? `Only owners of ${linkTeam?.name ?? "the team"} can change link access.`
      : null;
  const userById = new Map(users.map((u) => [u.id, u]));
  const owner = userById.get(root.ownerId);
  const taken = new Set([root.ownerId, ...members.map((m) => m.principalId)]);
  const candidates = users.filter((u) => !taken.has(u.id));

  const run = (p: Promise<unknown>) =>
    void p.catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Couldn't change sharing"),
    );
  const teamName = (id: string | null) => teams.find((t) => t.id === id)?.name ?? "the team";
  const placeLabel = (key: string) =>
    key === "personal"
      ? "Private documents"
      : key === "workspace"
        ? workspaceName
        : teamName(key.slice(5));
  /** Who gains or loses access when the tree moves, in words. */
  const movement = (from: string, to: string): string[] => {
    const who = (key: string) =>
      key === "workspace"
        ? `everyone in ${workspaceName} (guests excluded)`
        : key.startsWith("team:")
          ? `members of ${teamName(key.slice(5))}`
          : null;
    const lines: string[] = [];
    const lost = who(from);
    const gained = who(to);
    if (gained) lines.push(`Gains access: ${gained}.`);
    if (lost) lines.push(`Loses access: ${lost}, unless added directly.`);
    lines.push("People added directly keep their access.");
    return lines;
  };

  return (
    <>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
            aria-label="Share"
          >
            <LockOpen className="size-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[420px] rounded-xl p-0">
          <div className="space-y-4 p-4">
            {root.id !== doc.id && (
              <p className="text-[12px] text-muted-foreground">
                Sharing is set on{" "}
                <Link {...documentPath(workspaceKey, root)} className="underline">
                  {root.title || "Untitled"}
                </Link>
                , the document this page belongs to.
              </p>
            )}
            {canShare &&
              (adding ? (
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
                            onEscape={() => setAdding(false)}
                          >
                            <CommandItem
                              value={value}
                              onSelect={() => {
                                setAdding(false);
                                run(shareDocument(workspaceId, root.id, u.id, "editor"));
                              }}
                            >
                              <UserAvatar id={u.id} name={u.name} image={u.image} />
                              <span className="truncate">{u.name}</span>
                              {u.role === "guest" && (
                                <span className="ml-auto text-[11px] text-muted-foreground">
                                  Guest
                                </span>
                              )}
                            </CommandItem>
                          </RowPreview>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex h-9 w-full items-center rounded-lg border bg-transparent px-3 text-left text-[14px] text-muted-foreground transition-colors outline-none hover:border-ring/50 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  Add people…
                </button>
              ))}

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
                            run(
                              shareDocument(
                                workspaceId,
                                root.id,
                                m.principalId,
                                v === "remove" ? null : (v as Role),
                              ),
                            )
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

            <section>
              <h3 className="mb-1.5 text-[13px] text-muted-foreground">General access</h3>
              <div className="flex h-8 items-center gap-2.5 text-[14px]">
                <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">
                  Anyone in the workspace with the link
                </span>
                <Select
                  value={root.linkAccess}
                  disabled={!canShare || linksOff || linkLocked}
                  onValueChange={(v) =>
                    run(setDocumentLinkAccess(workspaceId, root.id, v as "none" | "view" | "edit"))
                  }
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
                <p className="mb-1 pl-6.5 text-[12px] text-amber-600 dark:text-amber-400">
                  {linkHint}
                </p>
              )}
              <div className="flex h-8 items-center gap-2.5 text-[14px]">
                <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">
                  Anyone on the web with the link
                </span>
                <Select
                  value={published ? "view" : "none"}
                  // Anyone who may edit can stop publishing; starting needs the policy.
                  disabled={published ? !canShare : !canPublish}
                  onValueChange={(v) => {
                    if (v === "view") setConfirmPublish(true);
                    else run(unpublishDocument(workspaceId, root.id));
                  }}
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
          </div>

          <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
            <Select
              value={placeKey(root)}
              disabled={!isOwner}
              onValueChange={(v) => v !== placeKey(root) && setPendingPlace(v)}
            >
              <SelectTrigger
                size="sm"
                className={`${GHOST_SELECT} max-w-56 gap-2`}
                aria-label="Document location"
              >
                <PlaceIcon place={placeKey(root)} />
                <SelectValue>{placeLabel(placeKey(root))}</SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="personal">Private documents</SelectItem>
                {viewerRole !== "guest" && (
                  <SelectItem value="workspace">{workspaceName}</SelectItem>
                )}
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
        </PopoverContent>
      </Popover>

      <Dialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Publish to the web?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-1">
                <p>
                  Anyone with the link will be able to read “{root.title || "Untitled"}” and its
                  pages without signing in.
                </p>
                <p>Comments, people and other workspace data stay private.</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmPublish(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmPublish(false);
                run(
                  publishDocument(workspaceId, root.id).then(() =>
                    toast.success("Published. Copy the link to share it."),
                  ),
                );
              }}
            >
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingPlace !== null} onOpenChange={(o) => !o && setPendingPlace(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Move to {pendingPlace ? placeLabel(pendingPlace) : ""}?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-1">
                {pendingPlace &&
                  movement(placeKey(root), pendingPlace).map((line) => <p key={line}>{line}</p>)}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingPlace(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const place = pendingPlace ? placeFromKey(pendingPlace) : null;
                setPendingPlace(null);
                if (place) run(moveDocument(workspaceId, root.id, { parentId: null, place }));
              }}
            >
              Move
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
