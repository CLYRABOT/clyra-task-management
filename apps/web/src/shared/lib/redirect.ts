/**
 * Only same-origin paths are allowed as post-auth destinations. Rejects absolute URLs,
 * protocol-relative `//evil.com` and backslash tricks (open-redirect protection).
 */
export function safeRedirect(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return undefined;
  return value;
}

/** Search params accepted by /login and /signup. */
export function authSearch(s: Record<string, unknown>): {
  redirect?: string | undefined;
  email?: string | undefined;
  /** Error code from an OAuth or email-link redirect (Better Auth `errorURL`). */
  error?: string | undefined;
} {
  const email = typeof s.email === "string" && s.email.includes("@") ? s.email : undefined;
  const error =
    typeof s.error === "string" && /^[a-z_]{1,64}$/i.test(s.error) ? s.error : undefined;
  return { redirect: safeRedirect(s.redirect), email, error };
}
