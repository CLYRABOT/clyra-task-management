import { snapshotIdleDocuments } from "@clyra/commands";
import type { JobDefinition } from "../shared/definitions.ts";

/**
 * Turns a burst of edits into one version once the document has been quiet for a few minutes
 * (DOC18). Every minute; a pass with nothing pending writes nothing, and a retry finds the
 * snapshotted documents already cleared.
 */
export const documentVersionJob: JobDefinition = {
  name: "documents.versions",
  cron: "* * * * *",
  queue: { retryLimit: 1, expireInSeconds: 300 },
  concurrency: 1,
  async handle(_job, { db, log }) {
    const made = await snapshotIdleDocuments(db);
    if (made) log.info({ versions: made }, "saved document versions");
  },
};
