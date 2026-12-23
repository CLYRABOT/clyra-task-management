import { createLogger, loadEnv } from "@clyra/config";
import { createDb, pingDb, runMigrations } from "@clyra/db";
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

const { pool } = createDb(env.DATABASE_URL);
let shuttingDown = false;

const app = createApp({
  version: VERSION,
  isReady: async () => !shuttingDown && (await pingDb(pool)),
});

const server = serve({ fetch: app.fetch, port: env.CLYRA_PORT }, (info) => {
  log.info({ port: info.port }, "http server listening");
});

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "shutting down");
  server.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
