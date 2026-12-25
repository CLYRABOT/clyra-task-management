import { Redis } from "ioredis";
import { type Cache, remember } from "../cache/index.ts";

type Log = { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };

// INCR and the first EXPIRE in one round trip, so a crash between them can't leave a counter
// without a TTL (which would rate-limit someone forever).
const INCREMENT = `
local v = redis.call('INCR', KEYS[1])
if v == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return v`;

export function redisCache(opts: { url: string; log: Log; prefix?: string }): Cache {
  const prefix = opts.prefix ?? "clyra:";
  const client = new Redis(opts.url, {
    // Commands wait briefly while (re)connecting, then fail: callers treat the cache as optional
    // and fall back to Postgres rather than hang a request on a dead Redis.
    maxRetriesPerRequest: 1,
    commandTimeout: 1_000,
    connectTimeout: 2_000,
  });
  // Commands may queue during the first connect. After any failure they fail at once until
  // Redis is back, so no request waits out a reconnect: the caller falls back to Postgres.
  let failed = false;
  const reconnectListeners: Array<() => void> = [];
  client.on("ready", () => {
    if (!failed) return;
    failed = false;
    opts.log.info({}, "redis reconnected");
    for (const listener of reconnectListeners) listener();
  });
  client.on("error", (err: Error) => {
    if (!failed) opts.log.warn({ err: err.message }, "redis unavailable; falling back to Postgres");
    failed = true;
  });
  const up = () => {
    if (failed && client.status !== "ready") throw new Error(`redis not ready (${client.status})`);
    return client;
  };
  const k = (key: string) => prefix + key;

  const cache: Cache = {
    kind: "redis",
    get: async (key) => up().get(k(key)),
    set: async (key, value, ttl) => {
      if (ttl) await up().set(k(key), value, "EX", Math.max(1, Math.ceil(ttl)));
      else await up().set(k(key), value);
    },
    delete: async (key) => {
      await up().del(k(key));
    },
    getAndDelete: async (key) => up().getdel(k(key)),
    increment: async (key, ttl) =>
      Number(await up().eval(INCREMENT, 1, k(key), Math.max(1, Math.ceil(ttl)))),
    remember: (key, ttl, load) => remember(cache, key, ttl, load),
    deletePrefix: async (keyPrefix) => {
      const redis = up();
      let n = 0;
      // SCAN, not KEYS: never block Redis on a large keyspace.
      for await (const keys of redis.scanStream({ match: `${k(keyPrefix)}*`, count: 500 })) {
        if ((keys as string[]).length) n += await redis.unlink(...(keys as string[]));
      }
      return n;
    },
    onReconnect: (listener) => {
      reconnectListeners.push(listener);
    },
    ping: async () => {
      try {
        return (await client.ping()) === "PONG";
      } catch {
        return false;
      }
    },
    close: async () => {
      await client.quit().catch(() => client.disconnect());
    },
  };
  return cache;
}
