import { z } from "zod";

/** Ways to sign in that a workspace can allow or refuse (W2). SAML joins with the `ee/` work. */
export const LOGIN_METHODS = ["password", "email", "google", "passkey", "oidc"] as const;
export type LoginMethod = (typeof LOGIN_METHODS)[number];

export const LOGIN_METHOD_LABELS: Record<LoginMethod, string> = {
  password: "Email and password",
  email: "Email link or code",
  google: "Google",
  passkey: "Passkey",
  oidc: "OpenID Connect",
};

export const loginMethodSchema = z.enum(LOGIN_METHODS);

/**
 * Per-workspace security settings, stored as `workspace.security`. `allowedLoginMethods: null`
 * means every method is allowed.
 */
export const workspaceSecuritySchema = z.object({
  allowedLoginMethods: z
    .array(loginMethodSchema)
    .min(1, "Allow at least one sign-in method")
    .nullable()
    .default(null),
  /** Admins may sign in any way (owners always may, so nobody locks the workspace). */
  adminsBypassLoginRestriction: z.boolean().default(true),
});
export type WorkspaceSecurity = z.infer<typeof workspaceSecuritySchema>;

/** A partial change. No defaults here: a field left out must keep its stored value. */
export const updateSecuritySchema = z.object({
  allowedLoginMethods: z
    .array(loginMethodSchema)
    .min(1, "Allow at least one sign-in method")
    .nullable()
    .optional(),
  adminsBypassLoginRestriction: z.boolean().optional(),
});

/** Stored settings, tolerant of rows written before a field existed. */
export function readWorkspaceSecurity(raw: unknown): WorkspaceSecurity {
  const parsed = workspaceSecuritySchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : workspaceSecuritySchema.parse({});
}

/** The method a session was created with, from the auth method recorded at sign-in. */
export function loginMethodOf(authMethod: string | null | undefined): LoginMethod | null {
  switch (authMethod) {
    case "password":
    case "password_reset":
      return "password";
    case "email_code":
    case "email_link":
    case "magic_link":
      return "email";
    case "google":
    case "passkey":
      return authMethod;
    case undefined:
    case null:
      return null;
    default:
      // Any other OAuth/OIDC callback provider.
      return authMethod.startsWith("sso") || authMethod.startsWith("oidc") ? "oidc" : null;
  }
}

/**
 * May a member whose session used `method` enter the workspace? Owners always may (lockout
 * guard), admins when the bypass is on, and guests because they were invited directly to a
 * team. A session whose method is unknown (created before methods were recorded) only passes
 * when nothing is restricted.
 */
export function loginMethodAllowed(
  security: WorkspaceSecurity,
  role: "owner" | "admin" | "member" | "guest",
  method: LoginMethod | null,
): boolean {
  const allowed = security.allowedLoginMethods;
  if (!allowed) return true;
  if (role === "owner" || role === "guest") return true;
  if (role === "admin" && security.adminsBypassLoginRestriction) return true;
  return method !== null && allowed.includes(method);
}
