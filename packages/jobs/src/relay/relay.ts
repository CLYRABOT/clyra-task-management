import type { OutboxEvent } from "@clyra/commands";
import type { createDb } from "@clyra/db";
import type { PoolClient } from "pg";
import type { PgBoss } from "pg-boss";
import type { JobLogger } from "../shared/definitions.ts";

type Pool = ReturnType<typeof createDb>["pool"];

const BATCH = 200;
/** How long an event with no consumer in this process waits for a worker that has one. */
const UNCLAIMED_GRACE = "1 minute";

type Row = {
  id: string;
  workspace_id: string;
  topic: string;
  actor_id: string | null;
  payload: unknown;
  created_at: Date;
};

/**
 * Move one batch of unrelayed outbox events into pg-boss: for every event, one job on each queue
 * subscribed to its topic. Reading the rows, inserting the jobs and stamping `relayed_at` happen in
 * one transaction, so each event becomes its jobs exactly once, even with several workers
 * (SKIP LOCKED hands each worker different rows). Returns how many events were relayed.
 *
 * Only topics this process has consumers for are taken. During a rolling deploy an older worker
 * then leaves a new topic to the newer workers instead of swallowing it. Events no running worker
 * consumes are stamped after UNCLAIMED_GRACE, so they don't pile up.
 *
 * Jobs run concurrently and may run out of event order; consumers must not rely on ordering.
 */
export async function relayOnce(
  pool: Pool,
  boss: PgBoss,
  subscriptions: ReadonlyMap<string, readonly string[]>,
): Promise<number> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("begin");
    const topics = [...subscriptions.keys()];
    const { rows } = await client.query<Row>(
      `select id, workspace_id, topic, actor_id, payload, created_at
         from outbox where relayed_at is null and topic = any($2::text[])
         order by id limit $1 for update skip locked`,
      [BATCH, topics],
    );
    await client.query(
      `update outbox set relayed_at = now()
        where id in (select id from outbox
                      where relayed_at is null and not (topic = any($1::text[]))
                        and created_at < now() - $2::interval
                      limit $3 for update skip locked)`,
      [topics, UNCLAIMED_GRACE, BATCH],
    );
    if (rows.length === 0) {
      await client.query("commit");
      return 0;
    }
    const byQueue = new Map<string, OutboxEvent[]>();
    for (const r of rows) {
      const event = {
        id: r.id,
        workspaceId: r.workspace_id,
        topic: r.topic,
        actorId: r.actor_id,
        payload: r.payload,
        createdAt: r.created_at.toISOString(),
      } as OutboxEvent;
      for (const queue of subscriptions.get(r.topic) ?? []) {
        const list = byQueue.get(queue) ?? [];
        list.push(event);
        byQueue.set(queue, list);
      }
    }
    // pg-boss writes the jobs on our connection, inside our transaction.
    const db = { executeSql: (text: string, values?: unknown[]) => client.query(text, values) };
    for (const [queue, events] of byQueue) {
      await boss.insert(
        queue,
        events.map((e) => ({ data: e })),
        { db },
      );
    }
    await client.query("update outbox set relayed_at = now() where id = any($1::uuid[])", [
      rows.map((r) => r.id),
    ]);
    await client.query("commit");
    return rows.length;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Keep relaying: on every NOTIFY 'outbox' (sent at commit by `emit`) and on a fallback poll, drain
 * until the outbox is empty. One drain runs at a time per process.
 */
export function startRelay(opts: {
  pool: Pool;
  boss: PgBoss;
  subscriptions: ReadonlyMap<string, readonly string[]>;
  log: JobLogger;
  pollMs?: number;
}) {
  const { pool, boss, subscriptions, log } = opts;
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;

  const drain = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (running) {
      // A wake-up during a drain: go round once more when it ends, so nothing waits for the poll.
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          while (!stopped && (await relayOnce(pool, boss, subscriptions)) === BATCH) {}
        } while (again && !stopped);
      } catch (err) {
        log.error({ err }, "outbox relay failed; retrying on the next poll");
      } finally {
        running = null;
      }
    })();
    return running;
  };

  // Dedicated LISTEN connection, re-established if it drops. Polling covers the gaps.
  let listener: PoolClient | null = null;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  const listen = async () => {
    if (stopped) return;
    try {
      const c: PoolClient = await pool.connect();
      listener = c;
      c.on("notification", () => void drain());
      c.on("error", (err) => {
        log.warn({ err }, "outbox listener lost; reconnecting");
        c.release(true);
        if (listener === c) listener = null;
        reconnect = setTimeout(() => void listen(), 1000);
      });
      await c.query("listen outbox");
      void drain();
    } catch (err) {
      log.warn({ err }, "outbox listener could not connect; retrying");
      reconnect = setTimeout(() => void listen(), 2000);
    }
  };
  void listen();
  const poll = setInterval(() => void drain(), opts.pollMs ?? 5000);

  return {
    /** Relay everything pending now (tests, shutdown). */
    drain,
    async stop() {
      stopped = true;
      clearInterval(poll);
      clearTimeout(reconnect);
      await running;
      if (listener) {
        await listener.query("unlisten outbox").catch(() => {});
        listener.release();
        listener = null;
      }
    },
  };
}
