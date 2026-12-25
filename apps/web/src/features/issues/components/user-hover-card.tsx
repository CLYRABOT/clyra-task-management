import type { SyncedUser } from "@clyra/domain";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@clyra/ui/components/hover-card";
import { cn } from "@clyra/ui/lib/utils";
import { useSelector } from "@tanstack/react-store";
import { Clock } from "lucide-react";
import type { ReactNode } from "react";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { issuesStore } from "../data/store.ts";
import { useSyncStatus } from "../data/sync.ts";

const ROLE_LABEL: Record<SyncedUser["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

/** "11:33 AM", plus how far ahead or behind the viewer that is, in the user's time zone. */
export function localTime(
  timeZone: string,
  now = new Date(),
): { time: string; offset: string | null } {
  const time = new Intl.DateTimeFormat(undefined, { timeZone, timeStyle: "short" }).format(now);
  const minutes = (tz?: string) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) / 60_000;
  };
  const diff = minutes(timeZone) - minutes(undefined);
  if (diff === 0) return { time, offset: null };
  const h = Math.abs(diff) / 60;
  const amount = Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
  return { time, offset: diff > 0 ? `${amount} ahead` : `${amount} behind` };
}

/** Who someone is, shown on hover over their name, avatar or @mention. */
export function UserHoverCard({
  user,
  children,
  side = "top",
}: {
  user: SyncedUser;
  /** The trigger: a focusable element (button or link) so keyboard users can open it too. */
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <HoverCard openDelay={350} closeDelay={120}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent side={side} align="start" className="w-72 p-0 text-[13px]">
        <UserCard user={user} />
      </HoverCardContent>
    </HoverCard>
  );
}

export function UserCard({ user }: { user: SyncedUser }) {
  const status = useSyncStatus(user.workspaceId);
  const viewerId = useSelector(issuesStore, (s) => s.viewerId[user.workspaceId]);
  // You're "here" while connected, even before the first presence message arrives.
  const online =
    status.online.includes(user.id) || (user.id === viewerId && status.connection === "online");
  const zone = user.timeZone ? localTime(user.timeZone) : null;
  return (
    <section aria-label={`About ${user.name}`}>
      <div className="flex items-center gap-3 p-3">
        <UserAvatar
          id={user.id}
          name={user.name}
          image={user.image}
          className="size-10 text-[14px]"
        />
        <div className="min-w-0">
          <p className="truncate font-semibold text-[14px]">{user.name}</p>
          <p className="truncate text-muted-foreground">
            {user.displayName}
            <span aria-hidden="true"> · </span>
            {ROLE_LABEL[user.role]}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 border-t px-3 py-2.5">
        <p className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "mx-1 size-2 rounded-full",
              online ? "bg-emerald-500" : "border border-muted-foreground/60",
            )}
          />
          {online ? "Online" : "Offline"}
        </p>
        {zone && (
          <p className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>
              <span className="font-medium">{zone.time}</span>{" "}
              <span className="text-muted-foreground">
                local time{zone.offset && ` · ${zone.offset}`}
              </span>
            </span>
          </p>
        )}
      </div>
    </section>
  );
}
