/** One inbox row: what it's about, who did what, when, and whether it's unread or snoozed. */
import { cn } from "@clyra/ui/lib/utils";
import { AlarmClock } from "lucide-react";
import type { Ref } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { InboxRow as Row } from "../model/rows.ts";

export function InboxRow({
  ref,
  index,
  row,
  title,
  detail,
  time,
  actorId,
  actorName,
  actorImage,
  selected,
  onSelect,
}: {
  ref?: Ref<HTMLDivElement>;
  /** Position in the virtualized list, read back when the row is measured. */
  index?: number;
  row: Row;
  title: string;
  detail: string;
  time: string;
  actorId: string | null;
  actorName: string;
  actorImage: string | null;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      ref={ref}
      data-index={index}
      role="option"
      id={`inbox-row-${row.key}`}
      aria-selected={selected}
      aria-label={`${row.unread ? "Unread: " : ""}${title}. ${detail}`}
      tabIndex={-1}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter") onSelect();
      }}
      className={cn(
        "flex cursor-default items-start gap-2.5 border-b px-3 py-2.5 outline-none hover:bg-accent/50",
        selected && "bg-accent hover:bg-accent",
      )}
    >
      <span className="relative mt-0.5 shrink-0">
        <UserAvatar id={actorId} name={actorName} image={actorImage} className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[13px]",
              row.unread ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {title}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{time}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
            {detail}
          </span>
          {row.snoozedUntil && (
            <AlarmClock className="size-3 shrink-0 text-muted-foreground" aria-label="Snoozed" />
          )}
          {row.unread && (
            <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
          )}
        </div>
      </div>
    </div>
  );
}
