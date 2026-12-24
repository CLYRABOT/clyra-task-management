import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Input } from "@clyra/ui/components/input";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { ToggleGroup, ToggleGroupItem } from "@clyra/ui/components/toggle-group";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { Ellipsis, Mail } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import {
  invitationsQuery,
  type MemberRole,
  membersQuery,
  resendInvite,
  revokeInvite,
  updateMember,
  type WorkspaceMember,
} from "../data/members.ts";

const ROLE_LABEL: Record<MemberRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

type Filter = "all" | "active" | "suspended";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const formatDate = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : "Never");

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

function MemberRow({ member }: { member: WorkspaceMember }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const queryClient = useQueryClient();
  const isOwner = workspace.role === "owner";
  const self = member.principalId === me.user.id;
  // Admins can't touch owners; nobody manages themselves from here (Profile has Leave workspace).
  const canManage = !self && (isOwner || member.role !== "owner");
  const change = useMutation({
    mutationFn: (patch: Parameters<typeof updateMember>[2]) =>
      updateMember(workspace.id, member.principalId, patch),
    onSuccess: () => queryClient.invalidateQueries(membersQuery(workspace.id)),
    onError: (e) => toast.error(errorText(e)),
  });
  const suspended = member.status === "suspended";
  const roles: MemberRole[] = isOwner
    ? ["owner", "admin", "member", "guest"]
    : ["admin", "member", "guest"];
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <UserAvatar
        id={member.principalId}
        name={member.name}
        image={member.image}
        className={suspended ? "size-7 opacity-50" : "size-7"}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{member.name}</span>
          {self && <span className="text-[12px] text-muted-foreground">(you)</span>}
          {suspended && <Badge variant="outline">Suspended</Badge>}
        </div>
        <div className="truncate text-[12px] text-muted-foreground">
          {member.email} · @{member.username}
        </div>
      </div>
      <div className="hidden w-28 text-[12px] text-muted-foreground sm:block">
        <div>Joined {formatDate(member.joinedAt)}</div>
        <div>Seen {formatDate(member.lastSeenAt)}</div>
      </div>
      <span className="w-16 text-right text-[12px] text-muted-foreground">
        {ROLE_LABEL[member.role]}
      </span>
      {canManage ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Manage ${member.name}`}
              disabled={change.isPending}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>Role</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={member.role}
              onValueChange={(role) => change.mutate({ role: role as MemberRole })}
            >
              {roles.map((r) => (
                <DropdownMenuRadioItem key={r} value={r} className="text-[13px]">
                  {ROLE_LABEL[r]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-[13px]"
              variant={suspended ? "default" : "destructive"}
              onSelect={() => change.mutate({ status: suspended ? "active" : "suspended" })}
            >
              {suspended ? "Unsuspend" : "Suspend"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="size-8" />
      )}
    </li>
  );
}

function Invitations() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const { data: invites = [] } = useQuery(invitationsQuery(workspace.id));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("member");
  const { invite: focusInvite } = useSearch({ strict: false }) as { invite?: boolean };
  const inviteRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusInvite) inviteRef.current?.focus();
  }, [focusInvite]);
  const refresh = () => queryClient.invalidateQueries(invitationsQuery(workspace.id));
  const invite = useMutation({
    mutationFn: (v: { email: string; role: MemberRole }) =>
      resendInvite(workspace.id, v.email, v.role),
    onSuccess: (_r, v) => {
      toast.success(`Invitation sent to ${v.email}`);
      setEmail("");
      void refresh();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeInvite(workspace.id, id),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <SettingsSection title="Invitations" description="People who haven't joined yet.">
      <form
        className="mb-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) invite.mutate({ email: email.trim(), role });
        }}
      >
        <Input
          type="email"
          aria-label="Email to invite"
          ref={inviteRef}
          placeholder="name@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-8 min-w-48 flex-1"
        />
        <ToggleGroup
          type="single"
          aria-label="Role for the invite"
          variant="outline"
          size="sm"
          value={role}
          onValueChange={(v) => v && setRole(v as MemberRole)}
        >
          {(["admin", "member", "guest"] as const).map((r) => (
            <ToggleGroupItem key={r} value={r} className="px-2.5 text-[12px]">
              {ROLE_LABEL[r]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button type="submit" size="sm" disabled={invite.isPending || !email.trim()}>
          <Mail aria-hidden="true" /> Invite
        </Button>
      </form>
      {invites.length > 0 && (
        <ul aria-label="Pending invitations" className="divide-y rounded-lg border">
          {invites.map((inv) => (
            <li key={inv.id} className="flex items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1 truncate text-[13px]">{inv.email}</span>
              <span className="text-[12px] text-muted-foreground">{ROLE_LABEL[inv.role]}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={invite.isPending}
                onClick={() => invite.mutate({ email: inv.email, role: inv.role })}
              >
                Resend
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(inv.id)}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}

function Members() {
  const workspace = useCurrentWorkspace();
  const { data: members, isPending } = useQuery(membersQuery(workspace.id));
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (members ?? []).filter(
      (m) =>
        (filter === "all" || m.status === filter) &&
        (!q ||
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          m.username.includes(q)),
    );
  }, [members, filter, query]);
  const suspendedCount = members?.filter((m) => m.status === "suspended").length ?? 0;
  return (
    <SettingsSection
      title="Members"
      actions={
        <ToggleGroup
          type="single"
          aria-label="Show members"
          variant="outline"
          size="sm"
          value={filter}
          onValueChange={(v) => v && setFilter(v as Filter)}
        >
          <ToggleGroupItem value="all" className="px-2.5 text-[12px]">
            All
          </ToggleGroupItem>
          <ToggleGroupItem value="active" className="px-2.5 text-[12px]">
            Active
          </ToggleGroupItem>
          <ToggleGroupItem value="suspended" className="px-2.5 text-[12px]">
            Suspended{suspendedCount ? ` (${suspendedCount})` : ""}
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <Input
        type="search"
        aria-label="Search members"
        placeholder="Search by name, email or username"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="mb-3 h-8"
      />
      {isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : shown.length === 0 ? (
        <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
          No members match.
        </p>
      ) : (
        <ul aria-label="Workspace members" className="divide-y rounded-lg border">
          {shown.map((m) => (
            <MemberRow key={m.principalId} member={m} />
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}

export function MembersPage() {
  return (
    <AdminOnly title="Members">
      <SettingsFrame
        title="Members"
        description="Change roles, suspend people who shouldn't have access, and manage invitations."
      >
        <Members />
        <Invitations />
      </SettingsFrame>
    </AdminOnly>
  );
}
