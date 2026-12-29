/**
 * The inbox's right pane: the open notification's subject, with the inbox controls (back, snooze,
 * read, delete) in the embedded page's header, or a placeholder when nothing is open.
 */
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import { ArrowLeft, Ellipsis, Inbox, MailOpen, Trash2 } from "lucide-react";
import { EmbeddedHeaderProvider } from "#/shared/lib/embedded-header.tsx";
import type { InboxRow as Row } from "../model/rows.ts";
import { InboxDetail } from "./inbox-detail.tsx";
import { SnoozeMenu } from "./snooze-menu.tsx";

export function InboxDetailPane({
  current,
  snoozeOpen,
  onSnoozeOpenChange,
  onBack,
  onSnooze,
  onToggleRead,
  onRemove,
}: {
  current: Row | undefined;
  snoozeOpen: boolean;
  onSnoozeOpenChange: (open: boolean) => void;
  onBack: () => void;
  onSnooze: (row: Row, until: Date | null) => void;
  onToggleRead: (row: Row) => void;
  onRemove: (row: Row) => void;
}) {
  return (
    <section
      aria-label="Notification details"
      className={cn("min-w-0 flex-1 flex-col", current ? "flex" : "hidden xl:flex")}
    >
      {current ? (
        // The embedded page's header carries the inbox controls, so the pane has one header row.
        <EmbeddedHeaderProvider
          value={{
            leading: (
              <Button
                variant="ghost"
                size="icon-sm"
                className="-ml-1 size-7 text-muted-foreground xl:hidden"
                aria-label="Back to inbox"
                onClick={onBack}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
            ),
            trailing: (
              <>
                <SnoozeMenu
                  open={snoozeOpen}
                  onOpenChange={onSnoozeOpenChange}
                  disabled={false}
                  snoozed={Boolean(current.snoozedUntil)}
                  onSnooze={(until) => onSnooze(current, until)}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="hidden size-7 text-muted-foreground sm:inline-flex"
                  aria-label={current.unread ? "Mark as read" : "Mark as unread"}
                  title="Read or unread (U)"
                  onClick={() => onToggleRead(current)}
                >
                  <MailOpen className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="hidden size-7 text-muted-foreground sm:inline-flex"
                  aria-label="Delete notification"
                  title="Delete (Backspace)"
                  onClick={() => onRemove(current)}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
                {/* Phones: read and delete fold into one menu so the title keeps its room. */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 text-muted-foreground sm:hidden"
                      aria-label="Notification actions"
                    >
                      <Ellipsis className="size-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem
                      className="text-[13px]"
                      onSelect={() => onToggleRead(current)}
                    >
                      <MailOpen aria-hidden="true" />
                      {current.unread ? "Mark as read" : "Mark as unread"}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-[13px]" onSelect={() => onRemove(current)}>
                      <Trash2 aria-hidden="true" /> Delete notification
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ),
          }}
        >
          <InboxDetail subject={current.subject} />
        </EmbeddedHeaderProvider>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 text-muted-foreground">
          <Inbox className="size-24 stroke-[1.1]" aria-hidden="true" />
          <p className="text-[14px]">No notification selected</p>
        </div>
      )}
    </section>
  );
}
