import type { EventTopic, OutboxEvent } from "@clyra/commands";
import type { createDb } from "@clyra/db";
import type { Job, QueueOptions } from "pg-boss";

export type JobLogger = {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
};

type Db = ReturnType<typeof createDb>;

/** What a handler gets: the Drizzle client for commands and queries, the raw pool for plain SQL. */
/** Operator settings jobs need, from the server env. */
export type JobSettings = { auditRetentionDays: number };

export type JobContext = { db: Db["db"]; pool: Db["pool"]; log: JobLogger; settings: JobSettings };

/**
 * One background job type. A job runs from an outbox event (`on`), on a schedule (`cron`), or
 * when code sends it directly. Handlers must be idempotent: a job is retried after a crash or a
 * timeout, so it can run more than once.
 */
export type JobDefinition<T = unknown> = {
  /** Queue name, `area.action` (e.g. `notify.issue`, `maintenance.prune`). */
  name: string;
  /** Outbox topics that each create one job, with the event as its data. */
  on?: readonly EventTopic[];
  /** Cron expression, evaluated in UTC. */
  cron?: string;
  /** Retries, timeouts and retention. Defaults: 3 retries with backoff, 5 minute timeout. */
  queue?: QueueOptions;
  /** How many jobs of this type one process runs at once. Default 2. */
  concurrency?: number;
  handle: (job: Job<T>, ctx: JobContext) => Promise<void>;
};

/** Typed helper for event-driven jobs: the handler receives the event it subscribed to. */
export function onEvent<T extends EventTopic>(
  def: Omit<JobDefinition<OutboxEvent<T>>, "on" | "cron"> & { on: readonly T[] },
): JobDefinition<OutboxEvent<T>> {
  return def;
}

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = {
  retryLimit: 3,
  retryDelay: 5,
  retryBackoff: true,
  retryDelayMax: 300,
  expireInSeconds: 300,
};
