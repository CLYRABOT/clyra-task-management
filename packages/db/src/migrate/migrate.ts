import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/** Arbitrary constant; every Clyra instance contends for the same lock. */
const MIGRATION_LOCK_ID = 7_242_001;

export const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/**
 * Apply pending migrations. Safe to call from many replicas at boot: a session-level
 * advisory lock makes exactly one instance migrate while the others wait, then find
 * nothing left to do.
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => {});
    await client.end();
  }
}

// `node src/migrate.ts` runs migrations directly.
if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  await runMigrations(url);
  console.log("migrations applied");
}
