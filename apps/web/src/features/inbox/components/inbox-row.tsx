/**
 * One inbox row, laid out like Linear's: a round avatar (the person, or an icon for SLA warnings,
 * reminders and other system news), the subject and what happened, and on the right the subject's
 * status icon over its priority and the time.
 */
import type { NotificationType } from "@clyra/domain";
import { LogoMark } from "@clyra/ui/components/logo";
import { cn } from "@clyra/ui/lib/utils";
import { AlarmClock, CircleX, Flame } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import type { InboxRow as Row } from "../model/rows.ts";

function Badge({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={cn("relative flex size-9 items-center justify-center rounded-full", className)}
    >
      {children}
    </span>
  );
}

export function NotificationAvatar({
  type,
  actorId,
  actorName,
  actorImage,
}: {
  type: NotificationType;
  actorId: string | null;
  actorName: string;
  actorImage: string | null;
}) {
  if (type === "issue_sla_breached" || type === "issue_sla_high_risk") {
    const breached = type === "issue_sla_breached";
    return (
      <Badge
        className={breached ? "bg-red-500/15 text-red-500" : "bg-orange-500/15 text-orange-500"}
      >
        <Flame className="size-4.5" aria-hidden="true" />
        {breached && (
          <CircleX
            className="absolute right-1.5 bottom-1.5 size-3 fill-red-500 text-background"
            aria-hidden="true"
          />
        )}
      </Badge>
    );
  }
  if (type === "reminder")
    return (
      <Badge className="bg-indigo-500/15 text-indigo-400">
        <AlarmClock className="size-4.5" aria-hidden="true" />
      </Badge>
    );
  if (!actorId)
    return (
      <Badge className="overflow-hidden bg-subtle">
        <LogoMark className="size-9" />
      </Badge>
    );
  return <UserAvatar id={actorId} name={actorName} image={actorImage} className="size-9" />;
}

export function InboxRow({
  ref,
  index,
  row,
  title,
  detail,
  time,
  avatar,
  subjectIcon,
  priorityIcon,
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
  avatar: ReactNode;
  /** The issue's status icon, or the kind of thing it is (document, project…). */
  subjectIcon?: ReactNode;
  priorityIcon?: ReactNode;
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
      className="cursor-default px-2 py-px outline-none"
    >
      <div
        className={cn(
          "flex items-center gap-3 rounded-md px-2.5 py-2 hover:bg-accent/50",
          selected && "bg-accent hover:bg-accent",
        )}
      >
        <span className="shrink-0">{avatar}</span>
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "truncate text-[13px]",
              row.unread ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {title}
          </div>
          <div
            className={cn(
              "mt-0.5 truncate text-[13px]",
              row.unread ? "text-foreground/80" : "text-muted-foreground/80",
            )}
          >
            {detail}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 self-stretch justify-center">
          <span className="flex h-4 items-center text-muted-foreground [&_svg]:size-3.5">
            {subjectIcon}
          </span>
          <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground tabular-nums">
            {row.snoozedUntil && <AlarmClock className="size-3" aria-label="Snoozed" />}
            {priorityIcon}
            {row.unread && <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />}
            {time}
          </span>
        </div>
      </div>
    </div>
  );
}
