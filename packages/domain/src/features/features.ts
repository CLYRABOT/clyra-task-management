import { z } from "zod";
import { DEFAULT_GIT_BRANCH_FORMAT, GIT_BRANCH_FORMATS } from "../issue/index.ts";
import { WORK_WEEKS } from "../sla/index.ts";

/**
 * Per-workspace feature switches, stored as `workspace.features`. A switched-off feature drops
 * out of the navigation; its data stays.
 */
export const TEAM_CREATION = ["members", "admins"] as const;
export type TeamCreation = (typeof TEAM_CREATION)[number];

/**
 * Who may publish documents to the web (DOC20, D21): anyone who can edit the document, owners and
 * admins only, or nobody. Workspace documents have their own policy.
 */
export const PUBLISH_POLICIES = ["editors", "admins", "nobody"] as const;
export type PublishPolicy = (typeof PUBLISH_POLICIES)[number];

export const workspaceFeaturesSchema = z.object({
  initiatives: z.boolean().default(true),
  /** Who may create teams (T5). Kept here, not in security settings, because every member reads it. */
  teamCreation: z.enum(TEAM_CREATION).default("members"),
  /** Publishing team, project, initiative and issue documents (DOC20). */
  documentPublish: z.enum(PUBLISH_POLICIES).default("editors"),
  /** Publishing workspace documents: admins unless changed (D21). */
  workspaceDocumentPublish: z.enum(PUBLISH_POLICIES).default("admins"),
  /** SLAs on issues: rules apply and people can set them only while this is on. */
  slas: z.boolean().default(false),
  /** Which days count as business days for SLA deadlines. */
  slaWorkWeek: z.enum(WORK_WEEKS).default("mon-fri"),
  /** Set once the default rules were added, so deleting them all later doesn't bring them back. */
  slaDefaultsAdded: z.boolean().default(false),
  /** How "Copy git branch name" names branches, the same for everyone in the workspace. */
  gitBranchFormat: z.enum(GIT_BRANCH_FORMATS).default(DEFAULT_GIT_BRANCH_FORMAT),
});
export type WorkspaceFeatures = z.infer<typeof workspaceFeaturesSchema>;

/** A partial change: a field left out keeps its stored value. */
export const updateFeaturesSchema = z.object({
  initiatives: z.boolean().optional(),
  teamCreation: z.enum(TEAM_CREATION).optional(),
  gitBranchFormat: z.enum(GIT_BRANCH_FORMATS).optional(),
});

/** Stored switches, tolerant of rows written before a field existed. */
export function readWorkspaceFeatures(raw: unknown): WorkspaceFeatures {
  const parsed = workspaceFeaturesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : workspaceFeaturesSchema.parse({});
}

/** Settings → Features → Document sharing. A field left out keeps its stored value. */
export const updateDocumentSharingSchema = z.object({
  documentPublish: z.enum(PUBLISH_POLICIES).optional(),
  workspaceDocumentPublish: z.enum(PUBLISH_POLICIES).optional(),
});
export type UpdateDocumentSharingInput = z.infer<typeof updateDocumentSharingSchema>;

/** The policy that applies to a document tree with this container. */
export function publishPolicyFor(
  features: Pick<WorkspaceFeatures, "documentPublish" | "workspaceDocumentPublish">,
  container: string,
): PublishPolicy {
  return container === "workspace" ? features.workspaceDocumentPublish : features.documentPublish;
}

/** Whether someone may publish under `policy`, given their role and whether they can edit it. */
export function canPublishUnder(policy: PublishPolicy, role: string, canEdit: boolean): boolean {
  if (policy === "nobody" || !canEdit) return false;
  if (policy === "admins") return role === "owner" || role === "admin";
  return role !== "guest";
}

/** Whether someone with this workspace role may create a team. Guests never may. */
export function canCreateTeam(role: string, features: { teamCreation: TeamCreation }): boolean {
  if (role === "owner" || role === "admin") return true;
  return role === "member" && features.teamCreation === "members";
}
