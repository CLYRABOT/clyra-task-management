/**
 * The view's name in its header opens this menu: edit, duplicate, move, hand over, copy the
 * link, delete. Editors see every item; others can duplicate and copy the link.
 */
import type { SyncedView } from "@clyra/domain";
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, Copy, Link2, Pencil, Trash2, UserRound, Users } from "lucide-react";
import { useMemo, useState } from "react";
import {
  deleteView,
  duplicateView,
  moveView,
  restoreView,
  setViewOwner,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { copyText } from "#/shared/lib/clipboard.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ViewEditorDialog } from "./view-editor-dialog.tsx";
import { ViewIcon } from "./view-icon.tsx";

const placementOf = (v: SyncedView) => (v.scope === "team" ? `team:${v.teamId}` : v.scope);

export function ViewMenu({
  view,
  canEdit,
  startEditing = false,
  onEditDone,
}: {
  view: SyncedView;
  canEdit: boolean;
  /** Open the editor right away (a team tab that was just added). */
  startEditing?: boolean;
  onEditDone?: () => void;
}) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const teams = useTeams(workspace.id);
  const users = useUsers(workspace.id);
  const [editing, setEditingState] = useState(startEditing && canEdit);
  const setEditing = (open: boolean) => {
    setEditingState(open);
    if (!open) onEditDone?.();
  };
  const [deleting, setDeleting] = useState(false);
  const guest = workspace.role === "guest";
  const candidates = useMemo(() => users.filter((u) => u.role !== "guest"), [users]);
  const ws = workspace.urlKey;

  const open = (viewId: string) =>
    navigate({ to: "/$workspace/view/$viewId", params: { workspace: ws, viewId } });

  const duplicate = async () => {
    const id = await duplicateView(workspace.id, view.id);
    toast.success("View duplicated");
    await open(id);
  };

  const move = (value: string) => {
    if (value === placementOf(view)) return;
    const [scope, teamId] = value.startsWith("team:")
      ? (["team", value.slice(5)] as const)
      : ([value as "personal" | "workspace", null] as const);
    void moveView(workspace.id, view.id, scope, teamId).then(() => toast.success("View moved"));
  };

  const copyUrl = () => {
    const url = `${window.location.origin}/${ws}/view/${view.id}`;
    void copyText(url, "Copied view URL");
  };

  const remove = async () => {
    setDeleting(false);
    await deleteView(workspace.id, view.id);
    const team = view.contextual ? teams.find((t) => t.id === view.teamId) : undefined;
    if (team)
      await navigate({
        to: "/$workspace/team/$teamKey/$view",
        params: { workspace: ws, teamKey: team.key, view: "all" },
      });
    else await navigate({ to: "/$workspace/views", params: { workspace: ws } });
    toast("View deleted", {
      action: { label: "Undo", onClick: () => void restoreView(workspace.id, view.id) },
    });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-1 h-7 min-w-0 gap-1.5 px-1.5 font-medium"
            aria-label={`${view.name}: view options`}
          >
            <ViewIcon view={view} />
            <h1 className="truncate">{view.name}</h1>
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {canEdit && (
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Edit view…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void duplicate()}>
            <Copy aria-hidden="true" />
            Duplicate view
          </DropdownMenuItem>
          {canEdit && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Users aria-hidden="true" />
                Move to
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                <DropdownMenuRadioGroup value={placementOf(view)} onValueChange={move}>
                  <DropdownMenuRadioItem value="personal">Only me</DropdownMenuRadioItem>
                  {!guest && (
                    <DropdownMenuRadioItem value="workspace">Workspace</DropdownMenuRadioItem>
                  )}
                  {!guest &&
                    teams.map((t) => (
                      <DropdownMenuRadioItem key={t.id} value={`team:${t.id}`}>
                        {t.name}
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {canEdit && view.scope !== "personal" && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <UserRound aria-hidden="true" />
                Change owner
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                <DropdownMenuRadioGroup
                  value={view.ownerId ?? ""}
                  onValueChange={(id) =>
                    void setViewOwner(workspace.id, view.id, id).then(() =>
                      toast.success("Owner changed"),
                    )
                  }
                >
                  {candidates.map((u) => (
                    <DropdownMenuRadioItem key={u.id} value={u.id}>
                      <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />
                      {u.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem onSelect={copyUrl}>
            <Link2 aria-hidden="true" />
            Copy view URL
          </DropdownMenuItem>
          {canEdit && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                <Trash2 aria-hidden="true" />
                Delete view…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && (
        <ViewEditorDialog
          open={editing}
          onOpenChange={setEditing}
          target={{ mode: "edit", view }}
        />
      )}
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete view?</DialogTitle>
            <DialogDescription>
              “{view.name}” is removed for everyone who can see it. Nothing it lists is deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              Delete view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
