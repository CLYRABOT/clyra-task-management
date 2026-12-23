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
