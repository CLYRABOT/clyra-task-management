import pg from "pg";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";

// Runs when DATABASE_URL points at a Postgres (pnpm db:up locally, a service in CI).
describe.skipIf(!url)("Upgrading the database on start", () => {
  it("lets several server instances start at once and still leaves one migrated schema", async () => {
    // When three instances migrate at the same time
    await Promise.all([runMigrations(url), runMigrations(url), runMigrations(url)]);
    // Then none failed and the schema is there
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const { rows } = await client.query("select to_regclass('public.workspace') as t");
    await client.end();
    expect(rows[0].t).toBe("workspace");
  });
});
