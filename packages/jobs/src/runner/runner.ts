import type { createDb } from "@clyra/db";
import { PgBoss } from "pg-boss";
import { cycleScheduleJob } from "../cycles/index.ts";
import { documentVersionJob } from "../document-versions/index.ts";
import { pruneJob } from "../maintenance/index.ts";
import { notifyFanoutJob } from "../notify/index.ts";
import { startRelay } from "../relay/index.ts";
import { reminderFireJob } from "../reminders/index.ts";
import { richTextSnapshotJob } from "../richtext/index.ts";
import {
  DEFAULT_QUEUE_OPTIONS,
  type JobContext,
  type JobDefinition,
  type JobLogger,
  type JobSettings,
} from "../shared/definitions.ts";
import { slaNotifyJob } from "../slas/index.ts";
import { teamIssueMoveJob } from "../team-move/index.ts";

type Db = ReturnType<typeof createDb>;

/** Every job type the worker runs. Feature jobs (webhooks, …) are added here. */
// biome-ignore lint/suspicious/noExplicitAny: a registry of jobs with different data types
export const JOBS: readonly JobDefinition<any>[] = [
  pruneJob,
  richTextSnapshotJob,
  cycleScheduleJob,
  notifyFanoutJob,
  teamIssueMoveJob,
  documentVersionJob,
  reminderFireJob,
  slaNotifyJob,
];

/**
 * The worker side of background work: pg-boss (its tables live in the `pgboss` schema, which it
 * creates and migrates itself), one worker per job type, cron schedules, and the outbox relay.
 * Runs in the `all` and `worker` roles.
 */
export function createJobRunner(opts: {
  databaseUrl: string;
  db: Db["db"];
  pool: Db["pool"];
  log: JobLogger;
  // biome-ignore lint/suspicious/noExplicitAny: a registry of jobs with different data types
  jobs?: readonly JobDefinition<any>[];
  relayPollMs?: number;
  settings?: Partial<JobSettings>;
}) {
  const jobs = opts.jobs ?? JOBS;
  const names = new Set<string>();
  for (const j of jobs) {
    if (names.has(j.name)) throw new Error(`duplicate job name: ${j.name}`);
    names.add(j.name);
  }
  const subscriptions = new Map<string, string[]>();
  for (const j of jobs)
    for (const topic of j.on ?? [])
      subscriptions.set(topic, [...(subscriptions.get(topic) ?? []), j.name]);

  const boss = new PgBoss({
    connectionString: opts.databaseUrl,
    schema: "pgboss",
    application_name: "clyra-jobs",
    max: 4,
  });
  boss.on("error", (err) => opts.log.error({ err }, "job queue error"));
  const ctx: JobContext = {
    db: opts.db,
    pool: opts.pool,
    log: opts.log,
    settings: { auditRetentionDays: 90, ...opts.settings },
  };
  let relay: ReturnType<typeof startRelay> | null = null;

  return {
    boss,
    async start() {
      await boss.start();
      for (const j of jobs) {
        const options = { ...DEFAULT_QUEUE_OPTIONS, ...j.queue };
        // pg-boss only accepts a backoff cap together with backoff.
        if (!options.retryBackoff) delete options.retryDelayMax;
        await boss.createQueue(j.name, options);
        // createQueue leaves an existing queue alone; this applies changed options to it.
        await boss.updateQueue(j.name, options);
        await boss.work(
          j.name,
          // Without burst, a worker sleeps a full poll interval after every job, which caps a
          // queue at about one job a second and backs up fan-out after a busy minute.
          { batchSize: 1, localConcurrency: j.concurrency ?? 2, burstWhenBatchFull: true },
          async ([job]) => {
            if (!job) return;
            try {
              await j.handle(job, ctx);
            } catch (err) {
              opts.log.warn(
                { err, job: j.name, jobId: job.id, attempt: job.retryCount + 1 },
                "job failed",
              );
              throw err;
            }
          },
        );
        if (j.cron) await boss.schedule(j.name, j.cron, null, { tz: "UTC" });
      }
      relay = startRelay({
        pool: opts.pool,
        boss,
        subscriptions,
        log: opts.log,
        pollMs: opts.relayPollMs,
      });
      opts.log.info({ jobs: jobs.map((j) => j.name) }, "background jobs started");
    },
    /** Relay pending outbox events now (used by tests). */
    async drainOutbox() {
      await relay?.drain();
    },
    /** Stop taking work, let running jobs finish (up to 10 s), then close connections. */
    async stop() {
      await relay?.stop();
      await boss.stop({ graceful: true, timeout: 10_000 });
    },
  };
}

export type JobRunner = ReturnType<typeof createJobRunner>;
