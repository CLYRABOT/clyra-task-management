import { queryOptions } from "@tanstack/react-query";
import type { InviteLink } from "#/features/invitations/index.ts";
import { api } from "#/shared/lib/api.ts";

export type MemberRole = "owner" | "admin" | "member" | "guest";

export type WorkspaceMember = {
  principalId: string;
  role: MemberRole;
  status: "active" | "suspended";
  joinedAt: string;
  suspendedAt: string | null;
  name: string;
  username: string;
  email: string;
  image: string | null;
  lastSeenAt: string | null;
};

export type PendingInvite = {
  id: string;
  /** Null when invited by username: the inviter doesn't get to see the address. */
  email: string | null;
  user: { id: string; name: string; username: string; image: string | null } | null;
  role: MemberRole;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  teamIds: string[];
};

export const membersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () =>
      api<{ members: WorkspaceMember[] }>(`/api/v1/workspaces/${workspaceId}/members`).then(
        (r) => r.members,
      ),
  });

export const invitationsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace-invitations", workspaceId],
    queryFn: () =>
      api<{ invitations: PendingInvite[] }>(`/api/v1/workspaces/${workspaceId}/invitations`).then(
        (r) => r.invitations,
      ),
  });

export type InvitablePerson = {
  id: string;
  name: string;
  username: string;
  image: string | null;
  status: "member" | "invited" | null;
};

/** People on this server whose username or name starts with `q`. */
export const invitableQuery = (workspaceId: string, q: string) =>
  queryOptions({
    queryKey: ["invitable", workspaceId, q],
    queryFn: () =>
      api<{ people: InvitablePerson[] }>(
        `/api/v1/workspaces/${workspaceId}/invitable?q=${encodeURIComponent(q)}`,
      ).then((r) => r.people),
    staleTime: 10_000,
  });

export const updateMember = (
  workspaceId: string,
  principalId: string,
  patch: { role?: MemberRole; status?: "active" | "suspended" },
) =>
  api(`/api/v1/workspaces/${workspaceId}/members/${principalId}`, {
    method: "PATCH",
    body: patch,
  });

export const revokeInvite = (workspaceId: string, invitationId: string) =>
  api(`/api/v1/workspaces/${workspaceId}/invitations/${invitationId}`, { method: "DELETE" });

export const inviteMembers = (
  workspaceId: string,
  invites: ({ email: string } | { username: string })[],
  role: MemberRole,
  teamIds: string[],
) =>
  api<{ invited: string[]; skipped: string[]; links: InviteLink[] }>(
    `/api/v1/workspaces/${workspaceId}/invitations`,
    {
      method: "POST",
      body: { invites: invites.map((i) => ({ ...i, role })), teamIds },
    },
  );
