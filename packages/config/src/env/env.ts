import { z } from "zod";

export const roles = ["all", "web", "worker"] as const;
export type Role = (typeof roles)[number];

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CLYRA_URL: z.url().default("http://localhost:5173"),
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
  /** smtp://user:pass@host:587 (or smtps://). Unset: emails are logged. Dev default: Mailpit. */
  SMTP_URL: z
    .string()
    .regex(/^smtps?:\/\//, "SMTP_URL must be an smtp:// or smtps:// URL")
    .optional(),
  MAIL_FROM: z.string().default("Clyra <no-reply@clyra.local>"),
  /** Block password sign-in until the email address is verified. */
  CLYRA_REQUIRE_EMAIL_VERIFICATION: z.stringbool().default(false),
  /** open: anyone can sign up. invite-only: the first user, then invited emails only. */
  CLYRA_SIGNUP: z.enum(["open", "invite-only"]).default("open"),
  /** Throttle sign-in/sign-up/reset per IP. Default: on in production, off in development. */
  CLYRA_AUTH_RATE_LIMIT: z.stringbool().optional(),
  /** Days the workspace audit log is kept before the daily prune deletes older entries. */
  CLYRA_AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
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
