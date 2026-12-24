import { z } from "zod";

/**
 * Per-workspace feature switches, stored as `workspace.features`. A switched-off feature drops
 * out of the navigation; its data stays.
 */
export const workspaceFeaturesSchema = z.object({
  initiatives: z.boolean().default(true),
});
export type WorkspaceFeatures = z.infer<typeof workspaceFeaturesSchema>;

/** A partial change: a field left out keeps its stored value. */
export const updateFeaturesSchema = z.object({ initiatives: z.boolean().optional() });

/** Stored switches, tolerant of rows written before a field existed. */
export function readWorkspaceFeatures(raw: unknown): WorkspaceFeatures {
  const parsed = workspaceFeaturesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : workspaceFeaturesSchema.parse({});
}
