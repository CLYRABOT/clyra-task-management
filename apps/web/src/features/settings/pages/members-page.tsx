import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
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
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ChevronDown, Ellipsis, Mail, Search } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { type InviteLink, InviteLinks } from "#/features/invitations/index.ts";
import { useSyncStatus, useTeamMemberCounts, useTeams } from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { configQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { InviteDialog } from "../components/invite-dialog.tsx";
import {
  invitationsQuery,
  inviteMembers,
  type MemberRole,
  membersQuery,
  type PendingInvite,
  revokeInvite,
  updateMember,
  type WorkspaceMember,
} from "../data/members.ts";
import { downloadCsv } from "../lib/csv.ts";

const ROLE_LABEL: Record<MemberRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

type Filter = "all" | "members" | "invites" | "suspended";
const FILTER_LABEL: Record<Filter, string> = {
  all: "All",
  members: "Members",
  invites: "Pending invites",
  suspended: "Suspended",
};
type SortKey = "name" | "email" | "role" | "teams" | "joined" | "seen";

const thisYear = new Date().getFullYear();
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const fmt = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.getFullYear() === thisYear ? short.format(d) : long.format(d);
};
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");
const ROLE_ORDER: Record<MemberRole, number> = { owner: 0, admin: 1, member: 2, guest: 3 };

function RoleBadge({ role }: { role: MemberRole }) {
  const strong = role === "owner" || role === "admin";
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-md px-2 text-[12px]",
        strong ? "bg-primary/15 font-medium text-primary" : "text-muted-foreground",
      )}
    >
      {ROLE_LABEL[role]}
    </span>
  );
}

function MemberMenu({ member }: { member: WorkspaceMember }) {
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
  if (!canManage) return null;
  const suspended = member.status === "suspended";
  const roles: MemberRole[] = isOwner
    ? ["owner", "admin", "member", "guest"]
    : ["admin", "member", "guest"];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Manage ${member.name}`}
          disabled={change.isPending}
          className="text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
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
  );
}

const inviteLabel = (i: PendingInvite) => (i.user ? `@${i.user.username}` : (i.email ?? ""));

function InviteMenu({ invite }: { invite: PendingInvite }) {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const inviteEmails = useQuery(configQuery).data?.inviteEmails ?? true;
  const [links, setLinks] = useState<InviteLink[]>([]);
  const refresh = () => queryClient.invalidateQueries(invitationsQuery(workspace.id));
  const resend = useMutation({
    mutationFn: () =>
      inviteMembers(
        workspace.id,
        [invite.user ? { username: invite.user.username } : { email: invite.email ?? "" }],
        invite.role,
        invite.teamIds,
      ),
    onSuccess: (res) => {
      if (res.links.length) setLinks(res.links);
      else toast.success(`Invitation sent to ${inviteLabel(invite)}`);
      void refresh();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const revoke = useMutation({
    mutationFn: () => revokeInvite(workspace.id, invite.id),
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Manage invite for ${inviteLabel(invite)}`}
            className="text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem className="text-[13px]" onSelect={() => resend.mutate()}>
            {inviteEmails || invite.user ? "Resend invite" : "New invitation link…"}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-[13px]"
            variant="destructive"
            onSelect={() => revoke.mutate()}
          >
            Revoke invite
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={links.length > 0} onOpenChange={(o) => !o && setLinks([])}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New invitation link</DialogTitle>
            <DialogDescription>The link you made before no longer works.</DialogDescription>
          </DialogHeader>
          <InviteLinks links={links} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Members() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const { invite: inviteOpen } = useSearch({ strict: false }) as { invite?: boolean };
  const { data: members, isPending } = useQuery(membersQuery(workspace.id));
  const { data: invites = [] } = useQuery(invitationsQuery(workspace.id));
  const teamCounts = useTeamMemberCounts(workspace.id);
  const status = useSyncStatus(workspace.id);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const teams = useTeams(workspace.id);

  const online = (id: string) =>
    status.online.includes(id) || (id === me.user.id && status.connection === "online");
  const setInviteOpen = (open: boolean) =>
    void navigate({
      to: ".",
      search: (s: Record<string, unknown>) => ({ ...s, invite: open || undefined }),
    });

  const q = query.trim().toLowerCase();

  const sections = useMemo(() => {
    const matches = (...fields: string[]) => !q || fields.some((f) => f.toLowerCase().includes(q));
    const value = (m: WorkspaceMember): string | number => {
      switch (sort.key) {
        case "name":
          return m.name.toLowerCase();
        case "email":
          return m.email.toLowerCase();
        case "role":
          return ROLE_ORDER[m.role];
        case "teams":
          return teamCounts.get(m.principalId) ?? 0;
        case "joined":
          return m.joinedAt;
        case "seen":
          return m.lastSeenAt ?? "";
      }
    };
    const cmp = (a: WorkspaceMember, b: WorkspaceMember) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    };
    const shown = (members ?? []).filter((m) => matches(m.name, m.email, m.username));
    const active = shown.filter((m) => m.status === "active").sort(cmp);
    const suspended = shown.filter((m) => m.status === "suspended").sort(cmp);
    const pending = invites
      .filter((i) => matches(inviteLabel(i), i.user?.name ?? ""))
      .sort(
        (a, b) =>
          inviteLabel(a).localeCompare(inviteLabel(b)) * (sort.key === "email" ? sort.dir : 1),
      );
    return {
      active: filter === "all" || filter === "members" ? active : [],
      suspended: filter === "all" || filter === "suspended" ? suspended : [],
      pending: filter === "all" || filter === "invites" ? pending : [],
    };
  }, [members, invites, filter, q, sort, teamCounts]);

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      ["Name", "Username", "Email", "Role", "Status", "Teams", "Joined", "Last seen"],
      ...(members ?? []).map((m) => [
        m.name,
        m.username,
        m.email,
        ROLE_LABEL[m.role],
        m.status,
        teamCounts.get(m.principalId) ?? 0,
        m.joinedAt,
        m.lastSeenAt ?? "",
      ]),
      ...invites.map((i) => [
        i.user?.name ?? "",
        i.user?.username ?? "",
        i.email ?? "",
        ROLE_LABEL[i.role],
        "invited",
        i.teamIds.length,
        "",
        "",
      ]),
    ];
    downloadCsv(`${workspace.urlKey}-members.csv`, rows);
  };

  const header = (key: SortKey, label: string, className?: string) => {
    const active = sort.key === key;
    const Icon = sort.dir === 1 ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={cn("py-2 pr-3 text-left font-normal", className)}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() =>
            setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }))
          }
        >
          {label}
          {active && <Icon className="size-3" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  const group = (title: string, count: number, rows: ReactNode) =>
    count > 0 && (
      <Fragment key={title}>
        <tr>
          <th
            scope="rowgroup"
            colSpan={7}
            className="bg-subtle/70 px-3 py-2 text-left text-[12px] font-medium text-muted-foreground first:rounded-l-lg"
          >
            {title} <span className="ml-1 font-normal">{count}</span>
          </th>
        </tr>
        {rows}
      </Fragment>
    );

  const memberRow = (m: WorkspaceMember) => {
    const n = teamCounts.get(m.principalId) ?? 0;
    const here = online(m.principalId);
    return (
      <tr key={m.principalId} className="group/row h-14 hover:[&>td]:bg-subtle/40">
        <td className="pr-3 pl-3">
          <div className="flex min-w-0 items-center gap-3">
            <UserAvatar
              id={m.principalId}
              name={m.name}
              image={m.image}
              className={cn("size-7", m.status === "suspended" && "opacity-50")}
            />
            <div className="min-w-0">
              <p className="truncate font-medium">
                {m.name}
                {m.principalId === me.user.id && (
                  <span className="font-normal text-muted-foreground"> (you)</span>
                )}
              </p>
              <p className="truncate text-[12px] text-muted-foreground">{m.username}</p>
            </div>
          </div>
        </td>
        <td className="hidden truncate pr-3 text-muted-foreground md:table-cell">{m.email}</td>
        <td className="pr-3">
          {m.status === "suspended" ? (
            <span className="text-[12px] text-muted-foreground">Suspended</span>
          ) : (
            <RoleBadge role={m.role} />
          )}
        </td>
        <td className="hidden pr-3 text-muted-foreground sm:table-cell">
          {n ? `${n} ${n === 1 ? "team" : "teams"}` : ""}
        </td>
        <td className="hidden pr-3 text-muted-foreground lg:table-cell">{fmt(m.joinedAt)}</td>
        <td className="hidden pr-3 text-muted-foreground lg:table-cell">
          {here ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
              Online
            </span>
          ) : (
            fmt(m.lastSeenAt)
          )}
        </td>
        <td className="w-10 pr-2 text-right">
          <MemberMenu member={m} />
        </td>
      </tr>
    );
  };

  const inviteRow = (i: PendingInvite) => (
    <tr key={i.id} className="group/row h-14 hover:[&>td]:bg-subtle/40">
      <td className="pr-3 pl-3">
        <div className="flex min-w-0 items-center gap-3">
          {i.user ? (
            <UserAvatar
              id={i.user.id}
              name={i.user.name}
              image={i.user.image}
              className="size-7 opacity-70"
            />
          ) : (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground">
              <Mail className="size-3.5" aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-medium">{i.user?.name ?? i.email}</p>
            <p className="truncate text-[12px] text-muted-foreground">
              {i.user && `@${i.user.username} · `}
              {i.expired ? "Invite expired" : "Invited"}
            </p>
          </div>
        </div>
      </td>
      <td className="hidden truncate pr-3 text-muted-foreground md:table-cell">{i.email}</td>
      <td className="pr-3">
        <RoleBadge role={i.role} />
      </td>
      <td className="hidden pr-3 text-muted-foreground sm:table-cell">
        {i.teamIds.length ? `${i.teamIds.length} ${i.teamIds.length === 1 ? "team" : "teams"}` : ""}
      </td>
      <td className="hidden pr-3 text-muted-foreground lg:table-cell">{fmt(i.createdAt)}</td>
      <td className="hidden lg:table-cell" />
      <td className="w-10 pr-2 text-right">
        <InviteMenu invite={i} />
      </td>
    </tr>
  );

  const total = sections.active.length + sections.suspended.length + sections.pending.length;

  return (
    <SettingsFrame
      title="Members"
      wide
      actions={
        <>
          <Button variant="outline" size="sm" className="rounded-full" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button size="sm" className="rounded-full" onClick={() => setInviteOpen(true)}>
            Invite
          </Button>
        </>
      }
    >
      <div className="-mx-3 flex flex-col gap-3">
        <div className="flex items-center gap-2 px-3">
          <label className="flex h-9 max-w-sm flex-1 items-center gap-2 rounded-full border bg-subtle/50 px-3 focus-within:ring-2 focus-within:ring-ring/50">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search by name or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Show: ${FILTER_LABEL[filter]}`}
                className="h-9 rounded-lg"
              >
                {FILTER_LABEL[filter]}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44">
              <DropdownMenuRadioGroup value={filter} onValueChange={(v) => setFilter(v as Filter)}>
                {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                  <DropdownMenuRadioItem key={f} value={f} className="text-[13px]">
                    {FILTER_LABEL[f]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {isPending ? (
          <Skeleton className="mx-3 h-40" />
        ) : (
          <div className="overflow-x-auto">
            <table
              aria-label="Workspace members"
              className="w-full table-fixed border-separate border-spacing-0 text-[13px]"
            >
              <colgroup>
                <col />
                <col className="hidden w-[28%] md:table-column" />
                <col className="w-24" />
                <col className="hidden w-24 sm:table-column" />
                <col className="hidden w-24 lg:table-column" />
                <col className="hidden w-28 lg:table-column" />
                <col className="w-10" />
              </colgroup>
              <thead className="text-[12px] text-muted-foreground">
                <tr>
                  {header("name", "Name", "pl-3")}
                  {header("email", "Email", "hidden md:table-cell")}
                  {header("role", "Role")}
                  {header("teams", "Teams", "hidden sm:table-cell")}
                  {header("joined", "Joined", "hidden lg:table-cell")}
                  {header("seen", "Last seen", "hidden lg:table-cell")}
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {group("Active", sections.active.length, sections.active.map(memberRow))}
                {group("Suspended", sections.suspended.length, sections.suspended.map(memberRow))}
                {group("Pending invites", sections.pending.length, sections.pending.map(inviteRow))}
                {total === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      {q ? "No members match." : "Nobody here."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <InviteDialog open={!!inviteOpen} onOpenChange={setInviteOpen} teams={teams} />
    </SettingsFrame>
  );
}

export function MembersPage() {
  return (
    <AdminOnly title="Members">
      <Members />
    </AdminOnly>
  );
}
