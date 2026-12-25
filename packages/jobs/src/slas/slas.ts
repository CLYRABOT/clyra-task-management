import { fireSlaNotifications } from "@clyra/commands";
import type { JobDefinition } from "../shared/definitions.ts";

/**
 * Warns about SLAs that turned high risk or breached, every minute. Idempotent: each deadline
 * warns once per level, and the notification's unique key absorbs overlapping runs and retries.
 */
export const slaNotifyJob: JobDefinition = {
  name: "slas.notify",
  cron: "* * * * *",
  queue: { retryLimit: 2, expireInSeconds: 120 },
  concurrency: 1,
  async handle(_job, { db, log }) {
    const sent = await fireSlaNotifications(db);
    if (sent) log.info({ sent }, "sent SLA notifications");
  },
};
