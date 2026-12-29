/** The "…" beside the Inbox title: whole-inbox actions and a way to notification settings. */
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
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Link } from "@tanstack/react-router";
import { Ellipsis, MailCheck, MailX, Settings } from "lucide-react";
import { useState } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function InboxActionsMenu({
  onMarkAllRead,
  onDeleteAll,
  onDeleteRead,
}: {
  onMarkAllRead: () => void;
  onDeleteAll: () => void;
  onDeleteRead: () => void;
}) {
  const workspace = useCurrentWorkspace();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label="Inbox actions"
          >
            <Ellipsis className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuItem className="text-[13px]" onSelect={onMarkAllRead}>
            <MailCheck aria-hidden="true" /> Mark all as read
            <DropdownMenuShortcut>Alt U</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-[13px]" onSelect={() => setConfirm(true)}>
            <MailX aria-hidden="true" /> Delete all
          </DropdownMenuItem>
          <DropdownMenuItem className="text-[13px]" onSelect={onDeleteRead}>
            <MailX aria-hidden="true" /> Delete all read
            <DropdownMenuShortcut>⇧ ⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild className="text-[13px]">
            <Link to="/$workspace/settings/notifications" params={{ workspace: workspace.urlKey }}>
              <Settings aria-hidden="true" /> Notification settings
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete all notifications?</DialogTitle>
            <DialogDescription>
              Every notification goes, read, unread and snoozed. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                onDeleteAll();
              }}
            >
              Delete all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
