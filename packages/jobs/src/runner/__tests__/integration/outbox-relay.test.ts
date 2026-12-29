import { type DomainEvent, type EventTopic, emit } from "@clyra/commands";
import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relayOnce } from "../../../relay/index.ts";

const url = process.env.DATABASE_URL ?? "";

// Topics and queues are unique per test, so a dev server's worker on the same database never
// touches them (it only takes topics it has consumers for).
describe.skipIf(!url)("Outbox relay: events reach their job queues", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const workspaceId = newId();
  const boss = new PgBoss({ connectionString: url, schema: "pgboss", max: 2 });
  let n = 0;
  /** A topic and queue no one else uses. */
  const aTopic = () => {
    n++;
    return { topic: `test.relay${n}.${tag}`, queue: `test-relay${n}-${tag}` };
  };

  // Test-only topics aren't part of DomainEvent; the relay treats topics as plain strings.
  const anEvent = (topic: string, n: number) =>
    ({ topic: topic as EventTopic, payload: { n } }) as unknown as DomainEvent;
  const emitAll = (events: DomainEvent[]) =>
    db.transaction((tx) => emit(tx, workspaceId, null, events));
  const unrelayed = async (topic: string) =>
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

  it("delivers each event to its queue exactly once, even with two relays racing", async () => {
    const { topic, queue } = aTopic();
    await boss.createQueue(queue);
    await emitAll([anEvent(topic, 1), anEvent(topic, 2), anEvent(topic, 3)]);
    const subs = new Map([[topic, [queue]]]);
    // When two relays run at once
    const [a, b] = await Promise.all([relayOnce(pool, boss, subs), relayOnce(pool, boss, subs)]);
    // Then together they relayed three, and the queue holds each event once
    expect((a ?? 0) + (b ?? 0)).toBe(3);
    const jobs = await boss.findJobs<{ topic: string; payload: { n: number } }>(queue);
    expect(jobs.map((j) => j.data.payload.n).sort()).toEqual([1, 2, 3]);
    expect(jobs.every((j) => j.data.topic === topic)).toBe(true);
  });

  it("leaves nothing to relay once every event went out", async () => {
    const { topic, queue } = aTopic();
    await boss.createQueue(queue);
    await emitAll([anEvent(topic, 1), anEvent(topic, 2)]);
    const subs = new Map([[topic, [queue]]]);
    await relayOnce(pool, boss, subs);
    expect(await relayOnce(pool, boss, subs)).toBe(0);
    expect(await unrelayed(topic)).toBe(0);
  });

  it("keeps an event for later when it can't be queued", async () => {
    const { topic, queue } = aTopic(); // the queue isn't created: queueing into it fails
    await emitAll([anEvent(topic, 1)]);
    await expect(relayOnce(pool, boss, new Map([[topic, [queue]]]))).rejects.toThrow();
    expect(await unrelayed(topic)).toBe(1);
  });

  it("relays a kept event on the next try", async () => {
    const { topic, queue } = aTopic();
    await emitAll([anEvent(topic, 1)]);
    const subs = new Map([[topic, [queue]]]);
    await expect(relayOnce(pool, boss, subs)).rejects.toThrow();
    // When the queue exists on the next run
    await boss.createQueue(queue);
    expect(await relayOnce(pool, boss, subs)).toBe(1);
    expect(await boss.findJobs(queue)).toHaveLength(1);
  });

  it("marks events nobody consumes as handled, but only after a grace period", async () => {
    const { topic } = aTopic();
    // Given an unconsumed event from two minutes ago and one from now
    await pool.query(
      `insert into outbox (id, workspace_id, topic, payload, created_at)
       values ($1, $3, $4, '{}', now() - interval '2 minutes'), ($2, $3, $4, '{}', now())`,
      [newId(), newId(), workspaceId, topic],
    );
    // Then the old one is swept; the fresh one waits in case a newer worker consumes it. Polled,
    // because another worker on the same database (a running dev server) may hold the row a moment.
    await expect
      .poll(
        async () => {
          await relayOnce(pool, boss, new Map([[`test.other.${tag}`, []]]));
          return unrelayed(topic);
        },
        { timeout: 10_000, interval: 300 },
      )
      .toBe(1);
  });
});
