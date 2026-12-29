import type { SyncedUser } from "@clyra/domain";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { CloudOff, LoaderCircle } from "lucide-react";
import { useMemo } from "react";
import { useSyncStatus, useUsers } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

/** How many faces the stack shows before collapsing the rest into "+N". */
const STACK = 4;

const ROLE_LABEL: Record<SyncedUser["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

/**
 * Right end of every page header: offline/pending state, then the people connected to this
 * workspace right now (from the sync socket's presence messages), with the full list on click.
 */
export function LiveBar() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const status = useSyncStatus(workspace.id);
  const users = useUsers(workspace.id);

  const online = useMemo(() => {
    const ids = new Set(status.online);
    // You're always "here" while connected, even before the first presence message arrives.
    if (status.connection === "online") ids.add(me.user.id);
    const list = users.filter((u) => ids.has(u.id));
    // You first, then everyone else by name (useUsers already sorts by name).
    return [...list.filter((u) => u.id === me.user.id), ...list.filter((u) => u.id !== me.user.id)];
  }, [status.online, status.connection, users, me.user.id]);

  return (
    <>
      <SyncIndicator connection={status.connection} pending={status.pending} />
      {online.length > 0 && <OnlineUsers users={online} meId={me.user.id} />}
    </>
  );
}

function SyncIndicator({
  connection,
  pending,
}: {
  connection: "connecting" | "online" | "offline";
  pending: number;
}) {
  if (connection === "online" && pending === 0) return null;
  const offline = connection === "offline";
  const label = syncLabel(offline, pending);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-label={label}
          className={cn(
            "flex h-6 items-center gap-1.5 rounded-full px-2 text-[12px]",
            offline ? "bg-destructive/10 text-destructive" : "text-muted-foreground",
          )}
        >
          {offline ? (
            <CloudOff className="size-3.5" aria-hidden="true" />
          ) : (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">
            {offline ? "Offline" : pending > 0 ? "Saving" : "Connecting"}
          </span>
          {pending > 0 && <span className="tabular-nums">{pending}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function syncLabel(offline: boolean, pending: number) {
  const changes = `${pending} ${pending === 1 ? "change" : "changes"}`;
  if (offline)
    return pending > 0
      ? `Offline. ${changes} will sync when you're back online`
      : "Offline. Changes will sync when you're back online";
  return pending > 0 ? `Saving ${changes}…` : "Connecting…";
}

function OnlineUsers({ users, meId }: { users: SyncedUser[]; meId: string }) {
  const shown = users.slice(0, STACK);
  const rest = users.length - shown.length;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${users.length} online`}
        className="flex items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="flex -space-x-1.5">
          {shown.map((u) => (
            <span key={u.id} className="relative rounded-full ring-2 ring-background">
              <UserAvatar id={u.id} name={u.name} image={u.image} className="size-6" />
            </span>
          ))}
          {rest > 0 && (
            <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background tabular-nums">
              +{rest}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <div className="flex items-center gap-2 border-b px-3 py-2 text-[12px] font-medium">
          <span className="size-2 rounded-full bg-success" aria-hidden="true" />
          Online now
          <span className="ml-auto text-muted-foreground tabular-nums">{users.length}</span>
        </div>
        <ul aria-label="Online now" className="max-h-72 overflow-y-auto py-1">
          {users.map((u) => (
            <li key={u.id} className="flex items-center gap-2.5 px-3 py-1.5">
              <span className="relative">
                <UserAvatar id={u.id} name={u.name} image={u.image} className="size-7" />
                <span
                  className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success ring-2 ring-popover"
                  aria-hidden="true"
                />
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13px] font-medium">
                  {u.displayName || u.name}
                  {u.id === meId && (
                    <span className="font-normal text-muted-foreground"> (you)</span>
                  )}
                </span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {u.name} · {ROLE_LABEL[u.role]}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
