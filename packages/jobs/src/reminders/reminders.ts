import { fireDueReminders } from "@clyra/commands";
import type { JobDefinition } from "../shared/definitions.ts";

/**
 * Turns due reminders into inbox notifications, every minute, so one arrives at most a minute
 * late. Idempotent: a retry or an overlapping run writes each notification once.
 */
export const reminderFireJob: JobDefinition = {
  name: "reminders.fire",
  cron: "* * * * *",
  queue: { retryLimit: 2, expireInSeconds: 120 },
  concurrency: 1,
  async handle(_job, { db, log }) {
    const fired = await fireDueReminders(db);
    if (fired) log.info({ fired }, "fired reminders");
  },
};
