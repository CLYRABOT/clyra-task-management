import { readFileSync } from "node:fs";
import { newId } from "@clyra/domain";
import pg from "pg";

export const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://clyra:clyra@127.0.0.1:5432/clyra";

export type Seed = { workspaceId: string; teamA: string; teamB: string; users: string[] };

/** Recreate the spike schema and seed one workspace, two teams, N users and `issues` issues. */
export async function resetAndSeed(opts: { users: number; issues: number }): Promise<Seed> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  await client.query(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  await client.query("SET search_path = spike");
  const workspaceId = newId();
  const teamA = newId();
  const teamB = newId();
  const users = Array.from({ length: opts.users }, (_, i) => `u${i + 1}`);
  await client.query("INSERT INTO workspace (id) VALUES ($1)", [workspaceId]);
  await client.query(
    "INSERT INTO team (id, workspace_id, key) VALUES ($1,$3,'ENG'), ($2,$3,'OPS')",
    [teamA, teamB, workspaceId],
  );
  for (const u of users) {
    await client.query("INSERT INTO membership (user_id, team_id) VALUES ($1,$2), ($1,$3)", [
      u,
      teamA,
      teamB,
    ]);
  }
  // Bulk insert issues with generate_series (fast for 10k+).
  await client.query(
    `INSERT INTO issue (id, workspace_id, team_id, title, status, priority, sort_order)
     SELECT gen_random_uuid(), $1, CASE WHEN g % 2 = 0 THEN $2::uuid ELSE $3::uuid END,
            'Issue ' || g, (ARRAY['backlog','todo','in_progress','done'])[1 + g % 4], g % 5, lpad(g::text, 8, '0')
     FROM generate_series(1, $4) g`,
    [workspaceId, teamA, teamB, opts.issues],
  );
  await client.end();
  return { workspaceId, teamA, teamB, users };
}

export async function dbIssues(): Promise<Map<string, Record<string, unknown>>> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  const { rows } = await client.query(
    "SELECT id, team_id, title, status, priority, assignee, sort_order FROM spike.issue",
  );
  const ws = await client.query("SELECT last_sync_id FROM spike.workspace");
  await client.end();
  const map = new Map(rows.map((r) => [r.id as string, r]));
  (map as Map<string, unknown> & { lastSyncId?: number }).lastSyncId = Number(
    ws.rows[0].last_sync_id,
  );
  return map;
}

export async function workspaceHead(): Promise<number> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  const ws = await client.query("SELECT last_sync_id FROM spike.workspace");
  await client.end();
  return Number(ws.rows[0].last_sync_id);
}
