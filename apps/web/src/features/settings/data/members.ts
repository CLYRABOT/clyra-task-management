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
  email: string;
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

export const resendInvite = (workspaceId: string, email: string, role: MemberRole) =>
  api(`/api/v1/workspaces/${workspaceId}/invitations`, {
    method: "POST",
    body: { invites: [{ email, role }] },
  });

export const inviteMembers = (
  workspaceId: string,
  invites: { email: string; role: MemberRole }[],
  teamIds: string[],
) =>
  api<{ invited: string[]; skipped: string[]; links: InviteLink[] }>(
    `/api/v1/workspaces/${workspaceId}/invitations`,
    {
      method: "POST",
      body: { invites, teamIds },
    },
  );
