import pg from "pg";
import { describe, expect, it } from "vitest";
import { runMigrations } from "../../migrate.ts";

const url = process.env.DATABASE_URL ?? "";

// Integration test: runs when DATABASE_URL points at a Postgres (pnpm db:up locally, a service in CI).
describe.skipIf(!url)("runMigrations", () => {
  it("is safe to run concurrently from several instances", async () => {
    await Promise.all([runMigrations(url), runMigrations(url), runMigrations(url)]);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const { rows } = await client.query("select to_regclass('public.workspace') as t");
    await client.end();
    expect(rows[0].t).toBe("workspace");
  });
});
