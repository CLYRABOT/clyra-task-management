import type { GitBranchFormat, Preferences, PublishPolicy, WorkWeek } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "./api.ts";

export type OnboardingStep = "profile" | "workspace" | "team" | "done";

export type InvitationPreview = {
  id: string;
  email: string;
  role: "admin" | "member" | "guest";
  status: "pending" | "accepted" | "revoked" | "expired";
  workspace: { id: string; name: string; urlKey: string; logoUrl: string | null };
  inviterId: string | null;
  inviterName: string;
  inviterImage: string | null;
};

/** `canJoin` false: this account must open the invitation link first. */
export type PendingInvitation = InvitationPreview & { canJoin: boolean };

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    username: string | null;
    emailVerified: boolean;
    image: string | null;
    productUpdates: boolean;
    preferences: Preferences;
    /** IANA time zone last reported by a browser, if any. */
    timeZone: string | null;
  };
  pendingInvitations: PendingInvitation[];
  workspaces: {
    id: string;
    name: string;
    urlKey: string;
    logoUrl: string | null;
    role: string;
    teamCount: number;
    /** Feature switches (Settings → Initiatives…). */
    features: {
      initiatives: boolean;
      teamCreation: "members" | "admins";
      /** Who may publish documents to the web (DOC20). */
      documentPublish: PublishPolicy;
      workspaceDocumentPublish: PublishPolicy;
      /** SLAs on issues, and which days count as business days. */
      slas: boolean;
      slaWorkWeek: WorkWeek;
      /** How "Copy git branch name" names branches. */
      gitBranchFormat: GitBranchFormat;
    };
    /** Set when this workspace refuses the way the current session signed in. */
    loginBlocked: { allowedMethods: string[] } | null;
  }[];
  onboarding: { step: OnboardingStep; workspaceId: string | null };
};

/** Current user, or null when signed out. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<Me | null> => {
    try {
      return await api<Me>("/api/v1/me");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  },
  staleTime: 10_000,
});

export type PublicConfig = {
  googleAuth: boolean;
  /** Company sign-in the server offers (OIDC, SAML). */
  sso: { id: "oidc" | "saml"; name: string }[];
  signup: "open" | "invite-only";
  requireEmailVerification: boolean;
  /** False: only invitations are emailed, so don't offer reset links, codes or verification. */
  accountEmails: boolean;
  /** False: invitations aren't emailed either, so the inviter passes on the links. */
  inviteEmails: boolean;
  /** The running server's version (settings Overview). */
  version: string;
};

export const configQuery = queryOptions({
  queryKey: ["config"],
  queryFn: () => api<PublicConfig>("/api/config"),
  staleTime: Number.POSITIVE_INFINITY,
});

/** Where a signed-in user belongs right now. */
export function stepPath(me: Me): string {
  switch (me.onboarding.step) {
    case "profile":
      return "/onboarding/profile";
    case "workspace":
      return "/onboarding/workspace";
    case "team":
      return "/onboarding/team";
    default:
      return `/${me.workspaces[0]?.urlKey ?? ""}`;
  }
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}
