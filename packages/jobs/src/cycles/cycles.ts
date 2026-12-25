import { advanceCycles } from "@clyra/commands";
import type { JobDefinition } from "../shared/definitions.ts";

/**
 * Starts and completes cycles as days turn over in each team's time zone. Every 15 minutes, so a
 * cycle ends at most that long after local midnight. Idempotent: a pass with nothing due writes
 * nothing.
 */
export const cycleScheduleJob: JobDefinition = {
  name: "cycles.schedule",
  cron: "*/15 * * * *",
  queue: { retryLimit: 1, expireInSeconds: 600 },
  concurrency: 1,
  async handle(_job, { db, log }) {
    const { changed, failed } = await advanceCycles(db);
    if (changed) log.info({ teams: changed }, "advanced cycles");
    for (const f of failed) log.error({ teamId: f.teamId, err: f.error }, "cycle schedule failed");
    // Retried as a whole; teams that succeeded have nothing left to do, so that's harmless.
    if (failed.length) throw new Error(`cycle schedule failed for ${failed.length} team(s)`);
  },
};
