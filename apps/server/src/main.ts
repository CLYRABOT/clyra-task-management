import type { Server } from "node:http";
import { join, resolve } from "node:path";
import { createApi, localFileStore } from "@clyra/api";
import { createAuth } from "@clyra/auth";
import { authSecondaryStorage, type Cache, memoryCache, redisCache } from "@clyra/cache";
import { createCollabService } from "@clyra/collab";
import { createLogger, loadEnv } from "@clyra/config";
import { createDb, pingDb, runMigrations } from "@clyra/db";
import { createMailer } from "@clyra/email";
import { createJobRunner, type JobRunner } from "@clyra/jobs";
import { createSyncService } from "@clyra/sync";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";

const VERSION = process.env.CLYRA_VERSION ?? "dev";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL, env.NODE_ENV === "development");

log.info({ role: env.CLYRA_ROLE, version: VERSION }, "starting clyra");

try {
  await runMigrations(env.DATABASE_URL);
} catch (err) {
  log.fatal({ err }, "could not apply database migrations; is Postgres reachable at DATABASE_URL?");
  process.exit(1);
}
log.info("migrations up to date");

const { db, pool } = createDb(env.DATABASE_URL);
let shuttingDown = false;

const google =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : undefined;
const { SSO_DOMAINS, OIDC_ISSUER_URL, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET } = env;
const { SAML_IDP_ENTITY_ID, SAML_IDP_SSO_URL, SAML_IDP_CERT } = env;
const oidc =
  OIDC_ISSUER_URL && OIDC_CLIENT_ID && OIDC_CLIENT_SECRET
    ? { issuer: OIDC_ISSUER_URL, clientId: OIDC_CLIENT_ID, clientSecret: OIDC_CLIENT_SECRET }
    : undefined;
const saml =
  SAML_IDP_ENTITY_ID && SAML_IDP_SSO_URL && SAML_IDP_CERT
    ? {
        entityId: SAML_IDP_ENTITY_ID,
        ssoUrl: SAML_IDP_SSO_URL,
        certs: SAML_IDP_CERT,
        emailAttribute: env.SAML_EMAIL_ATTRIBUTE,
      }
    : undefined;
// Dev uses the Mailpit container from `pnpm db:up` (UI at http://localhost:8025).
const smtpUrl =
  env.SMTP_URL ?? (env.NODE_ENV === "development" ? "smtp://localhost:1025" : undefined);
const mailer = createMailer({ smtpUrl, from: env.MAIL_FROM, log });
// Without account emails, those go to the log, where an admin can still copy a reset link.
const accountEmails = env.CLYRA_EMAILS === "all";
const accountMailer = accountEmails
  ? mailer
  : createMailer({ from: env.MAIL_FROM, log, logReason: `CLYRA_EMAILS=${env.CLYRA_EMAILS}` });
const inviteEmails = env.CLYRA_EMAILS !== "none";
if (!smtpUrl && inviteEmails)
  log.warn("SMTP_URL is not set: emails will be written to the log instead of sent");

// Dev uses the Valkey container from `pnpm db:up`. Without Redis, a per-process cache is used.
const redisUrl =
  env.REDIS_URL ?? (env.NODE_ENV === "development" ? "redis://localhost:6379" : undefined);
const cache: Cache = redisUrl ? redisCache({ url: redisUrl, log }) : memoryCache();
if (!redisUrl) log.info("REDIS_URL is not set: using an in-process cache (fine for one server)");

const auth = createAuth({
  db,
  baseUrl: env.CLYRA_URL,
  secret: env.CLYRA_SECRET_KEY,
  mailer: accountMailer,
  google,
  sso: SSO_DOMAINS && (oidc || saml) ? { domains: SSO_DOMAINS, oidc, saml } : undefined,
  requireEmailVerification: env.CLYRA_REQUIRE_EMAIL_VERIFICATION,
  signup: env.CLYRA_SIGNUP,
  rateLimit: env.CLYRA_AUTH_RATE_LIMIT ?? env.NODE_ENV === "production",
  secondaryStorage: cache.kind === "redis" ? authSecondaryStorage(cache, log) : undefined,
});
// Sockets remember their session, so revoking a session (Settings → Security) can close them.
const identify = async (headers: Headers) => {
  const session = await auth.api.getSession({ headers });
  return session
    ? {
        principalId: session.user.id,
        sessionId: session.session.id,
        loginMethod: session.session.loginMethod ?? null,
      }
    : null;
};
const sync = createSyncService({
  db,
  databaseUrl: env.DATABASE_URL,
  allowedOrigins: [new URL(env.CLYRA_URL).origin],
  authenticate: identify,
  log,
});
const collab = createCollabService({
  db,
  allowedOrigins: [new URL(env.CLYRA_URL).origin],
  authenticate: identify,
  log,
});
sync.hub.onSessionRevoked((sessionId) => collab.closeSession(sessionId));
const files = localFileStore(join(resolve(env.CLYRA_DATA_DIR), "uploads"));

// Roles (design §2): `all` runs everything; `web` serves HTTP and sync; `worker` runs background
// jobs and only answers health checks, so it can sit behind the same probes.
const serveWeb = env.CLYRA_ROLE !== "worker";
const runJobs = env.CLYRA_ROLE !== "web";

const app = createApp({
  version: VERSION,
  isReady: async () => !shuttingDown && (await pingDb(pool)),
  ...(serveWeb && {
    authHandler: (req: Request) => auth.handler(req),
    api: createApi({ db, auth, files, mailer, inviteEmails, baseUrl: env.CLYRA_URL }),
    sync: sync.routes,
    publicConfig: {
      googleAuth: Boolean(google),
      sso: [
        ...(oidc ? [{ id: "oidc" as const, name: env.OIDC_NAME ?? "SSO" }] : []),
        ...(saml ? [{ id: "saml" as const, name: env.SAML_NAME ?? "SAML SSO" }] : []),
      ],
      signup: env.CLYRA_SIGNUP,
      requireEmailVerification: env.CLYRA_REQUIRE_EMAIL_VERIFICATION,
      accountEmails,
      inviteEmails,
    },
  }),
});

const server = serve({ fetch: app.fetch, port: env.CLYRA_PORT }, (info) => {
  log.info({ port: info.port }, "http server listening");
});
if (serveWeb) {
  sync.hub.attach(server as unknown as Server);
  sync.hub.start();
  collab.attach(server as unknown as Server);
}

let jobs: JobRunner | null = null;
if (runJobs) {
  jobs = createJobRunner({
    databaseUrl: env.DATABASE_URL,
    db,
    pool,
    log,
    settings: { auditRetentionDays: env.CLYRA_AUDIT_RETENTION_DAYS },
  });
  try {
    await jobs.start();
  } catch (err) {
    log.fatal({ err }, "could not start background jobs");
    process.exit(1);
  }
}

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "shutting down");
  // Collab first: it writes pending document changes, which needs the pool still open.
  if (serveWeb) await Promise.all([sync.hub.stop(), collab.stop()]);
  server.close();
  await jobs?.stop();
  await Promise.all([pool.end(), cache.close()]);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
