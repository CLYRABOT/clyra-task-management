import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { createDb, runMigrations } from "@clyra/db";

/**
 * Development only: wipes the database and uploaded files, then re-applies migrations.
 * `pnpm db:reset` (asks first) or `pnpm db:reset --yes`.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const url = process.env.DATABASE_URL ?? "postgres://clyra:clyra@localhost:5432/clyra";
const dataDir = resolve(process.env.CLYRA_DATA_DIR ?? "./data");
const uploads = join(dataDir, "uploads");
const attachments = join(dataDir, "attachments");
const host = new URL(url).hostname;

// Refuse anything that might be real data, whatever flags are passed.
if (process.env.NODE_ENV === "production" || !LOCAL_HOSTS.has(host)) {
  console.error(
    `Refusing to reset: only a local development database can be reset (host: ${host}).`,
  );
  process.exit(1);
}

console.log(
  `This deletes ALL data in ${new URL(url).pathname.slice(1)}@${host} and ${uploads}, ${attachments}.`,
);
if (!process.argv.includes("--yes")) {
  if (!process.stdin.isTTY) {
    console.error("Not a terminal: pass --yes to confirm.");
    process.exit(1);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Type "reset" to continue: ');
  rl.close();
  if (answer.trim() !== "reset") {
    console.log("Cancelled.");
    process.exit(0);
  }
}

const { pool } = createDb(url, { max: 1 });
try {
  // Drizzle keeps its migration journal in the "drizzle" schema; drop it too so every migration reruns.
  await pool.query("drop schema if exists public cascade");
  await pool.query("drop schema if exists drizzle cascade");
  await pool.query("create schema public");
} finally {
  await pool.end();
}
await rm(uploads, { recursive: true, force: true });
await rm(attachments, { recursive: true, force: true });
await runMigrations(url);
console.log("Done: empty database with the latest schema. Everyone is signed out; sign up again.");
