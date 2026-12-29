/**
 * The Share popover (DOC11): people with direct access and their roles, general (link) access,
 * where the tree lives, and Copy link. Sharing is set on the tree's root; a page links there.
 */
import type { SyncedDocument, SyncedTeam, SyncedUser } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { toast } from "@clyra/ui/components/sonner";
import { Link } from "@tanstack/react-router";
import { LockOpen } from "lucide-react";
import { useState } from "react";
import {
  moveDocument,
  publishDocument,
  setDocumentLinkAccess,
  shareDocument,
  unpublishDocument,
  useDocumentMembers,
} from "#/features/issues/index.ts";
import { documentPath } from "../model/link.ts";
import {
  movementLines,
  placeFromKey,
  placeKey,
  placeLabel,
  useLinkPolicy,
  usePublishing,
} from "./share-access.ts";
import {
  AddPeople,
  GeneralAccess,
  MoveDialog,
  PeopleWithAccess,
  PlaceFooter,
  PublishDialog,
} from "./share-sections.tsx";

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
  const { canPublish, published, publishHint } = usePublishing(root, teams, viewerRole, canShare);
  const { linksOff, linkLocked, linkHint } = useLinkPolicy(root, teams, viewerRole);
  const userById = new Map(users.map((u) => [u.id, u]));
  const taken = new Set([root.ownerId, ...members.map((m) => m.principalId)]);
  const candidates = users.filter((u) => !taken.has(u.id));
  const place = placeKey(root);

  const run = (p: Promise<unknown>) =>
    void p.catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Couldn't change sharing"),
    );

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
            {canShare && (
              <AddPeople
                adding={adding}
                onAddingChange={setAdding}
                candidates={candidates}
                onAdd={(userId) => run(shareDocument(workspaceId, root.id, userId, "editor"))}
              />
            )}
            <PeopleWithAccess
              owner={userById.get(root.ownerId)}
              members={members}
              userById={userById}
              canShare={canShare}
              onRoleChange={(principalId, role) =>
                run(shareDocument(workspaceId, root.id, principalId, role))
              }
            />
            <GeneralAccess
              linkAccess={root.linkAccess}
              linkDisabled={!canShare || linksOff || linkLocked}
              linkHint={linkHint}
              onLinkAccess={(access) => run(setDocumentLinkAccess(workspaceId, root.id, access))}
              published={published}
              // Anyone who may edit can stop publishing; starting needs the policy.
              publishDisabled={published ? !canShare : !canPublish}
              publishHint={publishHint}
              onPublishChange={(publish) => {
                if (publish) setConfirmPublish(true);
                else run(unpublishDocument(workspaceId, root.id));
              }}
            />
          </div>
          <PlaceFooter
            place={place}
            label={placeLabel(place, workspaceName, teams)}
            canMove={isOwner}
            viewerRole={viewerRole}
            workspaceName={workspaceName}
            myTeams={myTeams}
            onPick={setPendingPlace}
            onCopyLink={onCopyLink}
          />
        </PopoverContent>
      </Popover>

      <PublishDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title={root.title}
        onPublish={() => {
          setConfirmPublish(false);
          run(
            publishDocument(workspaceId, root.id).then(() =>
              toast.success("Published. Copy the link to share it."),
            ),
          );
        }}
      />

      <MoveDialog
        label={pendingPlace ? placeLabel(pendingPlace, workspaceName, teams) : null}
        lines={pendingPlace ? movementLines(place, pendingPlace, workspaceName, teams) : []}
        onCancel={() => setPendingPlace(null)}
        onMove={() => {
          const to = pendingPlace ? placeFromKey(pendingPlace) : null;
          setPendingPlace(null);
          if (to) run(moveDocument(workspaceId, root.id, { parentId: null, place: to }));
        }}
      />
    </>
  );
}
