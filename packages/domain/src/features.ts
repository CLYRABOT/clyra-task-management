import { z } from "zod";

/**
 * Per-workspace feature switches, stored as `workspace.features`. A switched-off feature drops
 * out of the navigation; its data stays.
 */
export const TEAM_CREATION = ["members", "admins"] as const;
export type TeamCreation = (typeof TEAM_CREATION)[number];

export const workspaceFeaturesSchema = z.object({
  initiatives: z.boolean().default(true),
  /** Who may create teams (T5). Kept here, not in security settings, because every member reads it. */
  teamCreation: z.enum(TEAM_CREATION).default("members"),
});
export type WorkspaceFeatures = z.infer<typeof workspaceFeaturesSchema>;

/** A partial change: a field left out keeps its stored value. */
export const updateFeaturesSchema = z.object({
  initiatives: z.boolean().optional(),
  teamCreation: z.enum(TEAM_CREATION).optional(),
});

/** Stored switches, tolerant of rows written before a field existed. */
export function readWorkspaceFeatures(raw: unknown): WorkspaceFeatures {
  const parsed = workspaceFeaturesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : workspaceFeaturesSchema.parse({});
}

/** Whether someone with this workspace role may create a team. Guests never may. */
export function canCreateTeam(role: string, features: { teamCreation: TeamCreation }): boolean {
  if (role === "owner" || role === "admin") return true;
  return role === "member" && features.teamCreation === "members";
}
