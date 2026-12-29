import {
  createIssue,
  createTeam,
  createWorkspace,
  type DomainEvent,
  type EventTopic,
  emit,
  saveRichDoc,
  seedRichDoc,
} from "@clyra/commands";
import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { markdownToYUpdate, richDocName } from "@clyra/richtext";
import { type Job, PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pruneJob } from "../../../maintenance/index.ts";
import { relayOnce } from "../../../relay/index.ts";
import { richTextSnapshotJob } from "../../../richtext/index.ts";
import type { JobContext, JobDefinition } from "../../../shared/definitions.ts";
import { createJobRunner } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

// Integration tests against Postgres. Topics and queues are unique per run, so a dev server's
// worker on the same database never touches them (it only takes topics it has consumers for).
describe.skipIf(!url)("background jobs", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const workspaceId = newId();
  const boss = new PgBoss({ connectionString: url, schema: "pgboss", max: 2 });

  // Test-only topics aren't part of DomainEvent; the relay treats topics as plain strings.
  const event = (topic: string, n: number) =>
    ({ topic: topic as EventTopic, payload: { n } }) as unknown as DomainEvent;
  const emitAll = (events: DomainEvent[]) =>
    db.transaction((tx) => emit(tx, workspaceId, null, events));
  const pending = async (topic: string) =>
    (await pool.query("select id from outbox where topic = $1 and relayed_at is null", [topic]))
      .rows.length;

  beforeAll(async () => {
    await runMigrations(url);
    await boss.start();
  });

  afterAll(async () => {
    await boss.stop({ graceful: false });
    await pool.end();
  });

  it("relays each event to its queue exactly once, even with two relays racing", async () => {
    const topic = `test.relay.${tag}`;
    const queue = `test-relay-${tag}`;
    await boss.createQueue(queue);
    await emitAll([event(topic, 1), event(topic, 2), event(topic, 3)]);

    const subs = new Map([[topic, [queue]]]);
    const [a, b] = await Promise.all([relayOnce(pool, boss, subs), relayOnce(pool, boss, subs)]);
    expect((a ?? 0) + (b ?? 0)).toBe(3);
    expect(await relayOnce(pool, boss, subs)).toBe(0);
    expect(await pending(topic)).toBe(0);

    const jobs = await boss.findJobs<{ topic: string; payload: { n: number } }>(queue);
    expect(jobs.map((j) => j.data.payload.n).sort()).toEqual([1, 2, 3]);
    expect(jobs.every((j) => j.data.topic === topic)).toBe(true);
  });

  it("leaves events unrelayed when enqueueing fails, and relays them on the next try", async () => {
    const topic = `test.rollback.${tag}`;
    const queue = `test-rollback-${tag}`; // not created yet: inserting into it fails
    await emitAll([event(topic, 1)]);
    const subs = new Map([[topic, [queue]]]);

    await expect(relayOnce(pool, boss, subs)).rejects.toThrow();
    expect(await pending(topic)).toBe(1);

    await boss.createQueue(queue);
    expect(await relayOnce(pool, boss, subs)).toBe(1);
    expect(await boss.findJobs(queue)).toHaveLength(1);
  });

  it("stamps events nobody consumes only after a grace period", async () => {
    const topic = `test.unclaimed.${tag}`;
    await pool.query(
      `insert into outbox (id, workspace_id, topic, payload, created_at)
       values ($1, $3, $4, '{}', now() - interval '2 minutes'), ($2, $3, $4, '{}', now())`,
      [newId(), newId(), workspaceId, topic],
    );
    // The old one is swept; the fresh one waits in case a newer worker consumes it. Polled, because
    // another worker on the same database (a running dev server) may hold the row for a moment.
    await expect
      .poll(
        async () => {
          await relayOnce(pool, boss, new Map([[`test.other.${tag}`, []]]));
          return pending(topic);
        },
        { timeout: 10_000, interval: 300 },
      )
      .toBe(1);
  });

  it("runs a job from an emitted event, woken by NOTIFY, and retries it after a failure", async () => {
    const topic = `test.runner.${tag}`;
    const seen: number[] = [];
    let attempts = 0;
    const job: JobDefinition<{ payload: { n: number } }> = {
      name: `test-runner-${tag}`,
      on: [topic as EventTopic],
      queue: { retryLimit: 2, retryDelay: 0, retryBackoff: false },
      async handle(j) {
        attempts++;
        if (attempts === 1) throw new Error("first attempt fails");
        seen.push(j.data.payload.n);
      },
    };
    // A long poll interval: if the job runs promptly, the NOTIFY path delivered it.
    const runner = createJobRunner({
      databaseUrl: url,
      db,
      pool,
      log: silent,
      jobs: [job],
      relayPollMs: 60_000,
    });
    await runner.start();
    try {
      await emitAll([event(topic, 42)]);
      await expect.poll(() => seen, { timeout: 20_000, interval: 200 }).toEqual([42]);
      expect(attempts).toBe(2);
    } finally {
      await runner.stop();
    }
  });

  it("prune deletes old relayed events, old exactly-once results and expired tokens only", async () => {
    const topic = `test.prune.${tag}`;
    const oldRelayed = newId();
    const recentRelayed = newId();
    const oldPending = newId();
    await pool.query(
      `insert into outbox (id, workspace_id, topic, payload, created_at, relayed_at) values
         ($1, $4, $5, '{}', now() - interval '9 days', now() - interval '8 days'),
         ($2, $4, $5, '{}', now() - interval '1 day', now() - interval '1 day'),
         ($3, $4, $5, '{}', now() - interval '9 days', null)`,
      [oldRelayed, recentRelayed, oldPending, workspaceId, topic],
    );
    const oldTx = newId();
    const newTx = newId();
    await pool.query(
      `insert into client_transaction (workspace_id, client_tx_id, principal_id, sync_id, created_at)
       values ($1, $2, $1, 0, now() - interval '8 days'), ($1, $3, $1, 0, now())`,
      [workspaceId, oldTx, newTx],
    );
    const expired = `prune-expired-${tag}`;
    const valid = `prune-valid-${tag}`;
    await pool.query(
      `insert into verification (id, identifier, value, expires_at) values
         ($1, $2, 'x', now() - interval '2 days'), ($3, $4, 'x', now() + interval '1 hour')`,
      [newId(), expired, newId(), valid],
    );

    const ctx: JobContext = { db, pool, log: silent, settings: { auditRetentionDays: 90 } };
    await pruneJob.handle({ id: "manual", data: {} } as Job<unknown>, ctx);

    const outboxIds = (
      await pool.query("select id from outbox where topic = $1", [topic])
    ).rows.map((r) => r.id);
    expect(outboxIds.sort()).toEqual([recentRelayed, oldPending].sort());
    const txIds = (
      await pool.query("select client_tx_id from client_transaction where workspace_id = $1", [
        workspaceId,
      ])
    ).rows.map((r) => r.client_tx_id);
    expect(txIds).toEqual([newTx]);
    const tokens = (
      await pool.query("select identifier from verification where identifier = any($1)", [
        [expired, valid],
      ])
    ).rows.map((r) => r.identifier);
    expect(tokens).toEqual([valid]);
  });
});

describe.skipIf(!url)("rich text snapshot", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;

  afterAll(() => pool.end());

  it("renders the stored Yjs document into issue.description, idempotently", async () => {
    await runMigrations(url);
    const owner = newId();
    await db
      .insert(schema.user)
      .values({ id: owner, name: "o", username: owner, email: `snap.${tag}@example.com` });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    const ctx = { db, principalId: owner };
    const ws = (await createWorkspace(ctx, { name: "Snap", urlKey: `snap-${tag}`, logoUrl: null }))
      ?.id as string;
    const team = (await createTeam(ctx, ws, { name: "Snap", key: "SNP" })).id;
    const issue = await createIssue(ctx, ws, {
      id: newId(),
      teamId: team,
      title: "Snap",
      description: "seed",
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    const name = richDocName({ kind: "issue", id: issue.id, field: "description" });
    const markdown = "# Plan\n\n- ship **it**\n- then [docs](https://example.com)";
    await saveRichDoc(ctx, {
      name,
      workspaceId: ws,
      state: markdownToYUpdate(markdown),
    });

    const job = {
      id: "manual",
      data: {
        topic: "richdoc.saved",
        workspaceId: ws,
        actorId: owner,
        payload: { name, issueId: issue.id },
      },
    } as unknown as Parameters<typeof richTextSnapshotJob.handle>[0];
    const jobCtx: JobContext = { db, pool, log: silent, settings: { auditRetentionDays: 90 } };
    await richTextSnapshotJob.handle(job, jobCtx);
    await richTextSnapshotJob.handle(job, jobCtx);

    const row = await pool.query("select description from issue where id = $1", [issue.id]);
    expect(row.rows[0]?.description).toBe(markdown);
    const updates = (
      await pool.query("select 1 from sync_action where model_id = $1 and action = 'U'", [issue.id])
    ).rows;
    expect(updates).toHaveLength(1);
  });

  it("richtext.snapshot gives up on a state that can't be decoded instead of retrying", async () => {
    const ws = newId();
    const name = richDocName({ kind: "issue", id: newId(), field: "description" });
    // Seeded, not saved: no event, so a dev worker on this database never sees it.
    await seedRichDoc(db, { name, workspaceId: ws, state: Uint8Array.of(8) });
    const warnings: unknown[] = [];
    const job = {
      id: "broken",
      data: { topic: "richdoc.saved", workspaceId: ws, actorId: newId(), payload: { name } },
    } as unknown as Parameters<typeof richTextSnapshotJob.handle>[0];
    await richTextSnapshotJob.handle(job, {
      db,
      pool,
      log: { ...silent, warn: (o: unknown) => warnings.push(o) },
      settings: { auditRetentionDays: 90 },
    });
    expect(warnings).toHaveLength(1);
  });
});
