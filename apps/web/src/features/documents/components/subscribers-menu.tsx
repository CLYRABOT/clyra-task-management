/**
 * The bell on a document (DOC13): who's subscribed, as checkboxes, and "Subscribe a teammate".
 * You're always listed so you can follow or stop following it yourself.
 */
import type { SyncedUser } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing } from "lucide-react";
import { useState } from "react";
import { fetchDocumentSubscribers, setDocumentSubscriber } from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";

export function SubscribersMenu({
  workspaceId,
  documentId,
  viewerId,
  users,
}: {
  workspaceId: string;
  documentId: string;
  viewerId: string;
  users: SyncedUser[];
}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const key = ["documents", workspaceId, documentId, "subscribers"];
  const subscribers = useQuery({
    queryKey: key,
    queryFn: () => fetchDocumentSubscribers(workspaceId, documentId),
    staleTime: 30_000,
  });
  const ids = new Set(subscribers.data ?? []);
  const subscribed = ids.has(viewerId);
  const userById = new Map(users.map((u) => [u.id, u]));
  const listed = [viewerId, ...[...ids].filter((id) => id !== viewerId)];
  const others = users.filter((u) => !ids.has(u.id) && u.id !== viewerId);

  const toggle = (userId: string, on: boolean) => {
    queryClient.setQueryData<string[]>(key, (prev = []) =>
      on ? [...new Set([...prev, userId])] : prev.filter((id) => id !== userId),
    );
    void setDocumentSubscriber(workspaceId, documentId, userId, on).then(
      () => queryClient.invalidateQueries({ queryKey: key }),
      (e: unknown) => {
        void queryClient.invalidateQueries({ queryKey: key });
        toast.error(e instanceof Error ? e.message : "Couldn't change subscribers");
      },
    );
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
          aria-label={subscribed ? "Subscribed: change subscribers" : "Subscribe"}
        >
          {subscribed ? (
            <BellRing className="size-4" aria-hidden="true" />
          ) : (
            <Bell className="size-4" aria-hidden="true" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          Subscribers get notified about edits and comments
        </DropdownMenuLabel>
        {listed.map((id) => {
          const u = userById.get(id);
          const name = id === viewerId ? "You" : (u?.name ?? "Someone");
          return (
            <DropdownMenuCheckboxItem
              key={id}
              checked={ids.has(id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => toggle(id, on === true)}
            >
              <UserAvatar id={id} name={u?.name ?? name} image={u?.image} />
              <span className="truncate">{name}</span>
            </DropdownMenuCheckboxItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Subscribe a teammate</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 w-56 overflow-y-auto">
            {others.length === 0 && (
              <DropdownMenuLabel className="font-normal text-muted-foreground">
                Everyone is subscribed
              </DropdownMenuLabel>
            )}
            {others.map((u) => (
              <DropdownMenuItem key={u.id} onSelect={() => toggle(u.id, true)}>
                <UserAvatar id={u.id} name={u.name} image={u.image} />
                <span className="truncate">{u.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
