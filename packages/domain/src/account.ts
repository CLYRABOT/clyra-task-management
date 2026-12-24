import { z } from "zod";

/** A member who is suspended keeps their history but loses access, as if they weren't a member. */
export const MEMBER_STATUSES = ["active", "suspended"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const MEMBER_ROLES = ["owner", "admin", "member", "guest"] as const;
export const memberRoleSchema = z.enum(MEMBER_ROLES);

export const USERNAME_MIN = 2;
export const USERNAME_MAX = 32;
const USERNAME_RE = /^[a-z0-9._-]+$/;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN, `At least ${USERNAME_MIN} characters`)
  .max(USERNAME_MAX, `At most ${USERNAME_MAX} characters`)
  .regex(USERNAME_RE, "Lowercase letters, numbers, dots, dashes and underscores only");

/** Strip a free-form name down to username characters ("Ölly O'Brien" → "olly.obrien"). */
export function usernameBase(raw: string): string {
  const base = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ".")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/[._-]{2,}/g, (m) => m[0] ?? "")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, USERNAME_MAX);
  return base;
}

/**
 * A free username for a new account: from the name, else the email's local part, else "user",
 * with a number appended on collision. Shared by sign-up, SAML JIT and SCIM.
 */
export function generateUsername(
  name: string | null | undefined,
  email: string,
  taken: (candidate: string) => boolean,
): string {
  let base = usernameBase(name ?? "");
  if (base.length < USERNAME_MIN) base = usernameBase(email.split("@")[0] ?? "");
  if (base.length < USERNAME_MIN) base = "user";
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, USERNAME_MAX - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * How a person's name is shown to a viewer. Full names by default; a viewer can choose usernames
 * instead. Falls back to the full name when a username isn't known (older clients, deleted users).
 */
export function displayName(
  user: { name: string; username?: string | null | undefined } | null | undefined,
  viewer?: { fullNames?: boolean | undefined } | null,
): string {
  if (!user) return "Unknown";
  if (viewer?.fullNames === false && user.username) return user.username;
  return user.name;
}
