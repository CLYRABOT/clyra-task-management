import type { Database } from "@clyra/db";

/** Who is acting. `principalId` is the user (or, later, agent) making the change. */
export type CommandContext = {
  /** The database, or an open transaction when several commands run as one (sync mutate). */
  db: Database;
  principalId: string;
  /** Set when the change comes from a sync client, so it can match the delta to its pending tx. */
  clientTxId?: string | null;
};

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
