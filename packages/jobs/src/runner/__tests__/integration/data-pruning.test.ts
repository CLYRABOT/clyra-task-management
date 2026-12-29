import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import type { Job } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pruneJob } from "../../../maintenance/index.ts";
import type { JobContext } from "../../../shared/definitions.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!url)("Maintenance: pruning old data", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const workspaceId = newId();
  const topic = `test.prune.${tag}`;
  const outbox = { oldRelayed: newId(), recentRelayed: newId(), oldPending: newId() };
  const tx = { old: newId(), recent: newId() };
  const token = { expired: `prune-expired-${tag}`, valid: `prune-valid-${tag}` };

  beforeAll(async () => {
    await runMigrations(url);
    // Given outbox events relayed long ago, recently, and never
    await pool.query(
      `insert into outbox (id, workspace_id, topic, payload, created_at, relayed_at) values
         ($1, $4, $5, '{}', now() - interval '9 days', now() - interval '8 days'),
         ($2, $4, $5, '{}', now() - interval '1 day', now() - interval '1 day'),
         ($3, $4, $5, '{}', now() - interval '9 days', null)`,
      [outbox.oldRelayed, outbox.recentRelayed, outbox.oldPending, workspaceId, topic],
    );
    // …exactly-once results from eight days ago and from now
    await pool.query(
      `insert into client_transaction (workspace_id, client_tx_id, principal_id, sync_id, created_at)
       values ($1, $2, $1, 0, now() - interval '8 days'), ($1, $3, $1, 0, now())`,
      [workspaceId, tx.old, tx.recent],
    );
    // …and a verification token that expired and one still valid
    await pool.query(
      `insert into verification (id, identifier, value, expires_at) values
         ($1, $2, 'x', now() - interval '2 days'), ($3, $4, 'x', now() + interval '1 hour')`,
      [newId(), token.expired, newId(), token.valid],
    );
    // When the prune job runs
    const ctx: JobContext = { db, pool, log: silent, settings: { auditRetentionDays: 90 } };
    await pruneJob.handle({ id: "manual", data: {} } as Job<unknown>, ctx);
  });
  afterAll(() => pool.end());

  it("deletes relayed outbox events once they're old, and keeps recent or unrelayed ones", async () => {
    const ids = (await pool.query("select id from outbox where topic = $1", [topic])).rows.map(
      (r) => r.id,
    );
    expect(ids.sort()).toEqual([outbox.recentRelayed, outbox.oldPending].sort());
  });

  it("deletes old exactly-once results and keeps recent ones", async () => {
    const ids = (
      await pool.query("select client_tx_id from client_transaction where workspace_id = $1", [
        workspaceId,
      ])
    ).rows.map((r) => r.client_tx_id);
    expect(ids).toEqual([tx.recent]);
  });

  it("deletes expired verification tokens and keeps valid ones", async () => {
    const identifiers = (
      await pool.query("select identifier from verification where identifier = any($1)", [
        [token.expired, token.valid],
      ])
    ).rows.map((r) => r.identifier);
    expect(identifiers).toEqual([token.valid]);
  });
});
