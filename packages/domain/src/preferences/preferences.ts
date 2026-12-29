/**
 * Personal appearance settings. Stored on the user (server) so they follow you across devices;
 * the web app also caches them locally to paint the right theme before the first request.
 */
import { z } from "zod";

export const APPEARANCES = ["light", "dark", "system"] as const;
export const ACCENTS = ["neutral", "blue", "violet", "rose", "orange", "green", "teal"] as const;
export const DENSITIES = ["comfortable", "compact"] as const;
export const LAYOUTS = ["modern", "classic"] as const;
export const FONTS = [
  "inter",
  "geist",
  "geist-mono",
  "jetbrains-mono",
  "source-serif-4",
  "literata",
] as const;

/** True for an IANA time zone this runtime knows ("Europe/Berlin", "UTC"). */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z.object({
  timeZone: z.string().min(1).max(64).refine(isTimeZone, "Unknown time zone"),
});
export type TimeZoneInput = z.infer<typeof timeZoneSchema>;

export const preferencesSchema = z.object({
  appearance: z.enum(APPEARANCES),
  accent: z.enum(ACCENTS),
  density: z.enum(DENSITIES),
  layout: z.enum(LAYOUTS),
  font: z.enum(FONTS),
  /** Show people by full name (true) or by username. */
  fullNames: z.boolean(),
  /** Your order of "Your teams" in the sidebar (T13), by team id; teams not listed follow by name. */
  teamOrder: z.array(z.uuid()).max(1000),
  /** Documents (DOC19): colour document text by who wrote it. */
  documentAuthors: z.boolean(),
  /** Documents (DOC10): the "Pinned documents" explainer on Recent was dismissed. */
  documentPinsHintDismissed: z.boolean(),
  /**
   * Copying an issue's git branch name means starting on it: move it to the team's first started
   * status, and assign it to you if nobody has it. Alt skips this for one copy.
   */
  branchCopyStarts: z.boolean(),
});
export type Preferences = z.infer<typeof preferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = {
  appearance: "system",
  accent: "blue",
  density: "comfortable",
  layout: "modern",
  font: "inter",
  fullNames: true,
  teamOrder: [],
  documentAuthors: false,
  documentPinsHintDismissed: false,
  branchCopyStarts: false,
};

export const preferencesPatchSchema = preferencesSchema.partial();
export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;

/** Stored JSON may predate a field or hold a value we've since removed: fall back per field. */
export function readPreferences(raw: unknown): Preferences {
  const out = { ...DEFAULT_PREFERENCES };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]) {
      const parsed = preferencesSchema.shape[key].safeParse((raw as Record<string, unknown>)[key]);
      if (parsed.success) (out as Record<string, unknown>)[key] = parsed.data;
    }
  }
  return out;
}
