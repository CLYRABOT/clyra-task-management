import type { Database } from "@clyra/db";
import type { ApiKeyGrant } from "@clyra/domain";

/** Who is acting. `principalId` is the user (or, later, agent) making the change. */
export type CommandContext = {
  /** The database, or an open transaction when several commands run as one (sync mutate). */
  db: Database;
  principalId: string;
  /** Set when the change comes from a sync client, so it can match the delta to its pending tx. */
  clientTxId?: string | null;
  /**
   * How the acting session signed in, when the change comes from a signed-in session. Set, it
   * makes membership checks apply the workspace sign-in restrictions; left out (jobs, internal
   * calls) they don't. Null means a session from before methods were recorded.
   */
  loginMethod?: string | null | undefined;
  /** Set when the request was authenticated by a personal API key: limits what it may reach. */
  apiKey?: ApiKeyGrant | null | undefined;
  /** Where the request came from, recorded on audit entries. */
  request?: RequestInfo | undefined;
};

export type RequestInfo = {
  ip?: string | null | undefined;
  userAgent?: string | null | undefined;
  authMethod?: string | null | undefined;
};

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
