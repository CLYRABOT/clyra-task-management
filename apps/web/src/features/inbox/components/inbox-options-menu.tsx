/** Inbox options: what to show, in what order, and the whole-inbox actions. */
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Link } from "@tanstack/react-router";
import { CheckCheck, Settings, SlidersHorizontal, Trash2 } from "lucide-react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import type { InboxFilter } from "../model/rows.ts";
import { setInboxView, useInboxView } from "../store.ts";

const FILTERS: { value: InboxFilter; label: string }[] = [
  { value: "all", label: "All notifications" },
  { value: "assignments", label: "Assignments" },
  { value: "mentions", label: "Mentions" },
  { value: "comments", label: "Comments" },
  { value: "changes", label: "Status and priority" },
  { value: "updates", label: "Project and initiative updates" },
  { value: "reminders", label: "Reminders" },
];

export function InboxOptionsMenu({
  onMarkAllRead,
  onDeleteRead,
}: {
  onMarkAllRead: () => void;
  onDeleteRead: () => void;
}) {
  const view = useInboxView();
  const workspace = useCurrentWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground"
          aria-label="Inbox options"
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">
          Show
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={view.filter}
          onValueChange={(v) => setInboxView({ filter: v as InboxFilter })}
        >
          {FILTERS.map((f) => (
            <DropdownMenuRadioItem key={f.value} value={f.value} className="text-[13px]">
              {f.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          className="text-[13px]"
          checked={view.showSnoozed}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(c) => setInboxView({ showSnoozed: c })}
        >
          Show snoozed
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          className="text-[13px]"
          checked={view.unreadFirst}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(c) => setInboxView({ unreadFirst: c })}
        >
          Show unread first
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-[13px]" onSelect={onMarkAllRead}>
          <CheckCheck aria-hidden="true" /> Mark all as read
          <DropdownMenuShortcut>Alt U</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem className="text-[13px]" onSelect={onDeleteRead}>
          <Trash2 aria-hidden="true" /> Delete all read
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
  );
}
