/** What the Share popover may offer: publishing (DOC20/21), link policy (DOC12) and places. */
import {
  canPublishUnder,
  type DocumentPlace,
  publishPolicyFor,
  type SyncedDocument,
  type SyncedTeam,
} from "@clyra/domain";
import { useIssue, useTeamPermissions } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

type PublishPolicy = ReturnType<typeof publishPolicyFor>;

export const placeKey = (d: SyncedDocument) =>
  d.container === "team" ? `team:${d.teamId}` : d.container;

export function placeFromKey(key: string): DocumentPlace | null {
  if (key === "personal" || key === "workspace") return { container: key };
  if (key.startsWith("team:")) return { container: "team", teamId: key.slice(5) };
  return null;
}

const teamName = (teams: SyncedTeam[], id: string | null) =>
  teams.find((t) => t.id === id)?.name ?? "the team";

export function placeLabel(key: string, workspaceName: string, teams: SyncedTeam[]): string {
  if (key === "personal") return "Private documents";
  if (key === "workspace") return workspaceName;
  return teamName(teams, key.slice(5));
}

/** Who gains or loses access when the tree moves, in words. */
export function movementLines(
  from: string,
  to: string,
  workspaceName: string,
  teams: SyncedTeam[],
): string[] {
  const who = (key: string) =>
    key === "workspace"
      ? `everyone in ${workspaceName} (guests excluded)`
      : key.startsWith("team:")
        ? `members of ${teamName(teams, key.slice(5))}`
        : null;
  const lines: string[] = [];
  const lost = who(from);
  const gained = who(to);
  if (gained) lines.push(`Gains access: ${gained}.`);
  if (lost) lines.push(`Loses access: ${lost}, unless added directly.`);
  lines.push("People added directly keep their access.");
  return lines;
}

function unpublishableReason(root: SyncedDocument, team: SyncedTeam | undefined): string | null {
  if (root.container === "personal") return "Move it to a team or the workspace to publish it.";
  if (root.container === "team" && team?.private)
    return "Documents in a private team can't be published.";
  return null;
}

function publishHintFor(s: {
  paused: boolean;
  published: boolean;
  unpublishable: string | null;
  policy: PublishPolicy;
  canPublish: boolean;
}): string {
  if (s.paused) return "Paused: the link won't work until publishing is allowed again.";
  if (s.published)
    return "Anyone with the link can view this document and its pages, without signing in.";
  if (s.unpublishable) return s.unpublishable;
  if (s.policy === "nobody") return "Publishing is turned off in Settings → Document sharing.";
  if (s.policy === "admins" && !s.canPublish)
    return "Only workspace admins can publish this document.";
  return "Not public.";
}

/**
 * Publishing (DOC20/21): the workspace policy, and whether every member can see the tree.
 * Project and issue documents are checked by the server; it explains a refusal.
 */
export function usePublishing(
  root: SyncedDocument,
  teams: SyncedTeam[],
  viewerRole: string,
  canShare: boolean,
) {
  const { features } = useCurrentWorkspace();
  const policy = publishPolicyFor(features, root.container);
  const unpublishable = unpublishableReason(
    root,
    teams.find((t) => t.id === root.teamId),
  );
  const canPublish = !unpublishable && canPublishUnder(policy, viewerRole, canShare);
  const published = root.publicAccess === "view";
  const paused = published && (policy === "nobody" || unpublishable !== null);
  const publishHint = publishHintFor({ paused, published, unpublishable, policy, canPublish });
  return { canPublish, published, publishHint };
}

function linkTeamOf(
  root: SyncedDocument,
  teams: SyncedTeam[],
  issueTeamId: string | undefined,
): SyncedTeam | undefined {
  if (root.container === "team") return teams.find((t) => t.id === root.teamId);
  if (root.container === "issue") return teams.find((t) => t.id === issueTeamId);
  return undefined;
}

/** The team's link policy (DOC12), for team and issue documents. */
export function useLinkPolicy(root: SyncedDocument, teams: SyncedTeam[], viewerRole: string) {
  const linkIssue = useIssue(root.container === "issue" ? root.issueId : null);
  const linkTeam = linkTeamOf(root, teams, linkIssue?.teamId);
  const linkTeamCan = useTeamPermissions(linkTeam, viewerRole);
  const linksOff = linkTeam ? !linkTeam.docLinkSharing : false;
  const linkLocked = linkTeam?.docLinkSharers === "owners" && !linkTeamCan.manage;
  const name = linkTeam?.name;
  const linkHint = linksOff
    ? `${name ?? "This team"} has turned off sharing documents by link, so this link doesn't work for people outside the team.`
    : linkLocked
      ? `Only owners of ${name ?? "the team"} can change link access.`
      : null;
  return { linksOff, linkLocked, linkHint };
}
