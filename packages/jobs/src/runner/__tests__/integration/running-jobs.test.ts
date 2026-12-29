import { type DomainEvent, type EventTopic, emit } from "@clyra/commands";
import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobDefinition } from "../../../shared/definitions.ts";
import { createJobRunner } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

// Topics and job names are unique per test, so a dev server's worker on the same database never
// takes them.
describe.skipIf(!url)("Job runner: jobs run from emitted events", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const workspaceId = newId();

  const emitOne = (topic: string, n: number) =>
    db.transaction((tx) =>
      emit(tx, workspaceId, null, [
        { topic: topic as EventTopic, payload: { n } } as unknown as DomainEvent,
      ]),
    );

  /** Starts a runner with one job; `failFirst` makes its first attempt throw. */
  async function aRunnerWithJob(name: string, failFirst: boolean) {
    const topic = `test.${name}.${tag}`;
    const seen: number[] = [];
    const state = { attempts: 0 };
    const job: JobDefinition<{ payload: { n: number } }> = {
      name: `test-${name}-${tag}`,
      on: [topic as EventTopic],
      queue: { retryLimit: 2, retryDelay: 0, retryBackoff: false },
      async handle(j) {
        state.attempts++;
        if (failFirst && state.attempts === 1) throw new Error("first attempt fails");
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
    return { topic, seen, state, runner };
  }

  beforeAll(() => runMigrations(url));
  afterAll(() => pool.end());

  it("runs a job for an emitted event at once, woken by NOTIFY rather than the poll", async () => {
    const { topic, seen, runner } = await aRunnerWithJob("prompt", false);
    try {
      await emitOne(topic, 42);
      await expect.poll(() => seen, { timeout: 20_000, interval: 200 }).toEqual([42]);
    } finally {
      await runner.stop();
    }
  });

  it("retries a job whose attempt failed", async () => {
    const { topic, seen, state, runner } = await aRunnerWithJob("retry", true);
    try {
      await emitOne(topic, 7);
      await expect.poll(() => seen, { timeout: 20_000, interval: 200 }).toEqual([7]);
      expect(state.attempts).toBe(2);
    } finally {
      await runner.stop();
    }
  });
});
