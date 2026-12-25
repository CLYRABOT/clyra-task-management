import type { Identity, Who } from "../types/index.ts";

/** A usable identity, or null when the request is not signed in. */
export const identityOf = (id: Identity): Who | null =>
  !id
    ? null
    : typeof id === "string"
      ? { principalId: id, sessionId: null }
      : id.principalId
        ? id
        : null;

/** The membership-check form of an identity: the sign-in method only when there is a session. */
export const actorOf = (who: Who) =>
  who.loginMethod === undefined
    ? who.principalId
    : { principalId: who.principalId, loginMethod: who.loginMethod };
