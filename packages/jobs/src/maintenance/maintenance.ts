import {
  pruneAuditEntries,
  pruneDocumentVersions,
  pruneNotifications,
  purgeDeletedDocuments,
  purgeDeletedItems,
  purgeDeletedTeams,
} from "@clyra/commands";
import type { JobDefinition } from "../shared/definitions.ts";

/** How long rows that only matter briefly are kept before the daily prune removes them. */
export const RETENTION = {
  /** Relayed events: kept a week to help debug a side effect that went wrong. */
  outboxDays: 7,
  /** Exactly-once results: a client retries a lost request within minutes, not days. */
  clientTransactionDays: 7,
  /** Expired verification tokens (email verification, password reset) have no use at all. */
  expiredVerificationDays: 1,
} as const;

/**
 * Daily cleanup of tables that otherwise grow forever. Each delete is bounded by age, so running
 * it twice (a retry) does no harm.
 */
export const pruneJob: JobDefinition = {
  name: "maintenance.prune",
  cron: "17 3 * * *",
  queue: { retryLimit: 2, expireInSeconds: 600 },
  concurrency: 1,
  async handle(_job, { db, pool, log, settings }) {
    const deleted = async (text: string, days: number) =>
      (await pool.query(text, [`${days} days`])).rowCount ?? 0;
    const outbox = await deleted(
      "delete from outbox where relayed_at is not null and relayed_at < now() - $1::interval",
      RETENTION.outboxDays,
    );
    const clientTransactions = await deleted(
      "delete from client_transaction where created_at < now() - $1::interval",
      RETENTION.clientTransactionDays,
    );
    const verifications = await deleted(
      "delete from verification where expires_at < now() - $1::interval",
      RETENTION.expiredVerificationDays,
    );
    // Through a command, so open clients drop the pruned notifications too.
    const notifications = await pruneNotifications(db);
    // Batched: the audit log is the one table here that can hold millions of rows.
    const audit = await pruneAuditEntries(db, { days: settings.auditRetentionDays });
    // Teams deleted longer ago than the restore window (D19), with everything in them.
    const teams = await purgeDeletedTeams(db);
    // Issues and projects deleted longer ago than the trash window (T16).
    const trash = await purgeDeletedItems(db);
    // Documents deleted longer ago than their trash window (DOC7), with their bodies.
    const documents = await purgeDeletedDocuments(db);
    // Versions past their retention, beyond the newest few each document always keeps (DOC18).
    const versions = await pruneDocumentVersions(db);
    log.info(
      {
        outbox,
        clientTransactions,
        verifications,
        notifications,
        audit,
        teams,
        trash,
        documents,
        versions,
      },
      "pruned old rows",
    );
  },
};
