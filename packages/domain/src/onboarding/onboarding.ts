/**
 * Validation shared by the web forms and the server commands, so both reject the same input.
 */
import { z } from "zod";
import { usernameSchema } from "../account/index.ts";
import { isTimeZone } from "../preferences/index.ts";

export const RESERVED_URL_KEYS = new Set([
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "billing",
  "dashboard",
  "docs",
  "healthz",
  "help",
  "invite",
  "join",
  "login",
  "logout",
  "new",
  "onboarding",
  "readyz",
  "settings",
  "signup",
  "static",
  "support",
  "sync",
  "uploads",
  "www",
]);

export const personNameSchema = z
  .string()
  .trim()
  .min(1, "Required")
  .max(60, "Keep it under 60 characters");

export const profileSchema = z.object({
  firstName: personNameSchema,
  lastName: personNameSchema,
  image: z.string().max(500).nullable(),
  productUpdates: z.boolean(),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const urlKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "At least 3 characters")
  .max(32, "At most 32 characters")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters, numbers and single dashes only")
  .refine((k) => !RESERVED_URL_KEYS.has(k), "This URL is reserved");

export const workspaceSchema = z.object({
  name: z.string().trim().min(2, "At least 2 characters").max(64, "At most 64 characters"),
  urlKey: urlKeySchema,
  logoUrl: z.string().max(500).nullable(),
});
export type WorkspaceInput = z.infer<typeof workspaceSchema>;

export const teamKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,4}$/, "2–5 letters or digits, starting with a letter");

export const teamSchema = z.object({
  name: z.string().trim().min(2, "At least 2 characters").max(48, "At most 48 characters"),
  key: teamKeySchema,
  /** A short glyph (usually an emoji) shown on the team's tile; the key's first letter otherwise. */
  icon: z.string().trim().min(1).max(32).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, "Use a hex color like #4f46e5")
    .nullable()
    .optional(),
});
export type TeamInput = z.infer<typeof teamSchema>;

/**
 * Settings → Create a new team: the basics plus access, time zone, and a team to copy settings
 * from (statuses, team labels, cycle and team rules; never members). Batch 3 T19.
 */
export const createTeamSchema = teamSchema.extend({
  private: z.boolean().optional(),
  timeZone: z.string().min(1).max(64).refine(isTimeZone, "Unknown time zone").optional(),
  copyFromTeamId: z.uuid().nullable().optional(),
  /** Create it as a sub-team of this team (T20). */
  parentId: z.uuid().nullable().optional(),
});
export type CreateTeamInput = z.infer<typeof createTeamSchema>;

export const inviteRoleSchema = z.enum(["admin", "member", "guest"]);
export const invitesSchema = z.object({
  invites: z
    .array(
      z
        .object({
          email: z.email("Enter a valid email").toLowerCase().optional(),
          /** Someone who already has an account here. */
          username: usernameSchema.optional(),
          role: inviteRoleSchema,
        })
        .refine((i) => (i.email === undefined) !== (i.username === undefined), {
          message: "Give an email or a username",
        }),
    )
    .min(1)
    .max(50),
  /** Teams every invitee joins on accepting. */
  teamIds: z.array(z.uuid()).max(50).optional(),
});
export type InvitesInput = z.infer<typeof invitesSchema>;

/** "Acme Inc." → "acme-inc" */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

/** "Product Engineering" → "PE", "Design" → "DES" */
export function suggestTeamKey(name: string): string {
  const words = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return (words[0] ?? "").slice(0, 3);
  return words
    .map((w) => w[0])
    .join("")
    .slice(0, 5);
}
