import { X509Certificate } from "node:crypto";
import { z } from "zod";

export const roles = ["all", "web", "worker"] as const;
export type Role = (typeof roles)[number];

/** Compose files pass unset variables as "", so an empty value means "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const webUrl = z.url({ protocol: /^https?$/, error: "must be an http(s) URL" });

/**
 * One or more certificates, comma-separated (two while an IdP rotates its key). Each is a PEM, a
 * PEM with "\\n" for line breaks, or just its base64 body, since env files hold single lines.
 */
const certificates = z.string().transform((value, ctx) => {
  const pems = value
    .split(",")
    .map((c) => c.replace(/\\n/g, "\n").replace(/-----(BEGIN|END) CERTIFICATE-----|\s/g, ""))
    .filter(Boolean)
    .map(
      (b) =>
        `-----BEGIN CERTIFICATE-----\n${b.match(/.{1,64}/g)?.join("\n")}\n-----END CERTIFICATE-----`,
    );
  try {
    for (const pem of pems) new X509Certificate(pem);
    if (pems.length) return pems;
  } catch {
    // Reported below: the parser's own message says nothing useful to an admin.
  }
  ctx.addIssue({ code: "custom", message: "must be the IdP's X.509 signing certificate" });
  return z.NEVER;
});

const envObject = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CLYRA_URL: z.url().default("http://localhost:5183"),
  CLYRA_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CLYRA_ROLE: z.enum(roles).default("all"),
  CLYRA_SECRET_KEY: z.string().min(32, "CLYRA_SECRET_KEY must be at least 32 characters"),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "DATABASE_URL must be a postgres:// URL"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  /** Uploaded files and other local state. */
  CLYRA_DATA_DIR: z.string().default("./data"),
  /** Optional Redis/Valkey cache (redis:// or rediss://). Unset: in-process cache. Dev default: compose. */
  REDIS_URL: z
    .string()
    .regex(/^rediss?:\/\//, "REDIS_URL must be a redis:// or rediss:// URL")
    .optional(),
  /** Optional: enables "Continue with Google" when both are set. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Company email domains that may use SSO, comma-separated. Required with OIDC_* or SAML_*. */
  SSO_DOMAINS: optional(
    z
      .string()
      .transform((v) =>
        v
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(
        z
          .array(
            z.string().regex(/^([a-z0-9-]+\.)+[a-z0-9-]+$/, "must list domains like company.com"),
          )
          .min(1),
      ),
  ),
  /** OpenID Connect sign-in, on when issuer, client ID and secret are set (ADR-0014). */
  OIDC_ISSUER_URL: optional(webUrl),
  OIDC_CLIENT_ID: optional(z.string()),
  OIDC_CLIENT_SECRET: optional(z.string()),
  /** Shown on the button: "Continue with <name>". */
  OIDC_NAME: optional(z.string().max(40)),
  /** SAML 2.0 sign-in, on when entity ID, SSO URL and certificate are set (ADR-0014). */
  SAML_IDP_ENTITY_ID: optional(z.string()),
  SAML_IDP_SSO_URL: optional(webUrl),
  SAML_IDP_CERT: optional(certificates),
  SAML_NAME: optional(z.string().max(40)),
  /** Attribute holding the email address. Default: "email", else the NameID. */
  SAML_EMAIL_ATTRIBUTE: optional(z.string()),
  /** smtp://user:pass@host:587 (or smtps://). Unset: emails are logged. Dev default: Mailpit. */
  SMTP_URL: z
    .string()
    .regex(/^smtps?:\/\//, "SMTP_URL must be an smtp:// or smtps:// URL")
    .optional(),
  MAIL_FROM: z.string().default("Clyra <no-reply@clyra.local>"),
  /**
   * invitations: send only those. none: send nothing; admins copy invitation links instead.
   * Account emails (reset, sign-in code, verify) are then logged.
   */
  CLYRA_EMAILS: z.enum(["all", "invitations", "none"]).default("all"),
  /** Block password sign-in until the email address is verified. */
  CLYRA_REQUIRE_EMAIL_VERIFICATION: z.stringbool().default(false),
  /** open: anyone can sign up. invite-only: the first user, then invited emails only. */
  CLYRA_SIGNUP: z.enum(["open", "invite-only"]).default("open"),
  /** Throttle sign-in/sign-up/reset per IP. Default: on in production, off in development. */
  CLYRA_AUTH_RATE_LIMIT: z.stringbool().optional(),
  /** Days the workspace audit log is kept before the daily prune deletes older entries. */
  CLYRA_AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
});

const OIDC_KEYS = ["OIDC_ISSUER_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"] as const;
const SAML_KEYS = ["SAML_IDP_ENTITY_ID", "SAML_IDP_SSO_URL", "SAML_IDP_CERT"] as const;

/** Half-configured SSO stops the server instead of quietly leaving the button out. */
const envSchema = envObject.superRefine((env, ctx) => {
  const issue = (key: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [key], message });
  for (const keys of [OIDC_KEYS, SAML_KEYS]) {
    const missing = keys.filter((k) => env[k] === undefined);
    if (missing.length === keys.length) continue;
    for (const k of missing) issue(k, `required, because ${keys.find((x) => env[x])} is set`);
    if (!env.SSO_DOMAINS) issue("SSO_DOMAINS", "required for SSO, e.g. company.com");
  }
  if (env.CLYRA_EMAILS !== "all" && env.CLYRA_REQUIRE_EMAIL_VERIFICATION)
    issue("CLYRA_EMAILS", "must be all when CLYRA_REQUIRE_EMAIL_VERIFICATION is on");
  // Over plain http anyone on the path could answer as the identity provider.
  for (const key of ["OIDC_ISSUER_URL", "SAML_IDP_SSO_URL"] as const) {
    const url = env[key] ? new URL(env[key]) : null;
    if (env.NODE_ENV === "production" && url?.protocol === "http:" && url.hostname !== "localhost")
      issue(key, "must use https in production");
  }
});

export type Env = z.infer<typeof envSchema>;

/** Parse and validate configuration. Throws one readable error listing every problem. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  return result.data;
}
