import type { Cache } from "../cache/index.ts";

type Log = { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };

const PREFIX = "auth:";

/**
 * Better Auth "secondary storage" on top of the cache. Sessions and verification tokens are
 * also kept in Postgres, so every operation may fail soft and a miss falls back to the database:
 * sign-in, sign-out and password reset keep working while Redis is down.
 *
 * The one risk is a delete (sign-out, revoke, password reset) that didn't reach Redis: the old
 * entry would be served again once Redis is back. So after any missed write we drop the whole
 * auth namespace on reconnect, and the next lookups re-read the truth from Postgres.
 */
export function authSecondaryStorage(cache: Cache, log: Log) {
  let missedWrite = false;
  cache.onReconnect(() => {
    if (!missedWrite) return;
    cache.deletePrefix(PREFIX).then(
      (n) => {
        missedWrite = false;
        log.info({ keys: n }, "auth cache cleared after redis outage");
      },
      (err: Error) => log.warn({ err: err.message }, "could not clear auth cache after outage"),
    );
  });

  const soft = async <T>(op: string, fn: () => Promise<T>, fallback: T, write = false) => {
    try {
      return await fn();
    } catch (err) {
      if (write) missedWrite = true;
      log.warn({ err: (err as Error).message, op }, "auth cache operation failed");
      return fallback;
    }
  };
  const key = (k: string) => PREFIX + k;
  return {
    get: (k: string) => soft("get", () => cache.get(key(k)), null),
    getAndDelete: (k: string) => soft("getAndDelete", () => cache.getAndDelete(key(k)), null, true),
    set: (k: string, value: string, ttl?: number) =>
      soft("set", () => cache.set(key(k), value, ttl), undefined, true),
    // Fails open (no rate limit) rather than locking everyone out when Redis is down.
    increment: (k: string, ttl: number) => soft("increment", () => cache.increment(key(k), ttl), 0),
    delete: (k: string) => soft("delete", () => cache.delete(key(k)), undefined, true),
  };
}
