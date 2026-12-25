/**
 * A small key/value cache with TTLs. Redis (or Valkey) when REDIS_URL is set, otherwise an
 * in-process map. Postgres stays the source of truth: everything stored here must be safe to lose.
 */
export interface Cache {
  readonly kind: "redis" | "memory";
  get(key: string): Promise<string | null>;
  /** `ttlSeconds` omitted: no expiry. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
  getAndDelete(key: string): Promise<string | null>;
  /** +1, creating the key with `ttlSeconds` on first use. The TTL is never extended. */
  increment(key: string, ttlSeconds: number): Promise<number>;
  /** Read-through: return the cached JSON value, or load, store and return it. */
  remember<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T>;
  /** Delete every key starting with `prefix`. Returns how many were removed. */
  deletePrefix(prefix: string): Promise<number>;
  /** Called each time the backend comes back after an outage (never for the memory cache). */
  onReconnect(listener: () => void): void;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

type Entry = { value: string; expiresAt: number };

/** Single-process cache. Fine for one server; use Redis when running several. */
export function memoryCache(opts: { maxEntries?: number; now?: () => number } = {}): Cache {
  const max = opts.maxEntries ?? 10_000;
  const now = opts.now ?? Date.now;
  const map = new Map<string, Entry>();

  const read = (key: string): string | null => {
    const e = map.get(key);
    if (!e) return null;
    if (e.expiresAt <= now()) {
      map.delete(key);
      return null;
    }
    return e.value;
  };
  const write = (key: string, value: string, ttlSeconds?: number) => {
    map.delete(key);
    // Map keeps insertion order, so the first key is the oldest write: a cheap bounded cache.
    if (map.size >= max) map.delete(map.keys().next().value as string);
    map.set(key, { value, expiresAt: ttlSeconds ? now() + ttlSeconds * 1000 : Infinity });
  };

  const cache: Cache = {
    kind: "memory",
    get: async (key) => read(key),
    set: async (key, value, ttl) => write(key, value, ttl),
    delete: async (key) => {
      map.delete(key);
    },
    getAndDelete: async (key) => {
      const v = read(key);
      map.delete(key);
      return v;
    },
    increment: async (key, ttl) => {
      const e = map.get(key);
      if (!e || e.expiresAt <= now()) {
        write(key, "1", ttl);
        return 1;
      }
      const next = Number(e.value) + 1;
      e.value = String(next);
      return next;
    },
    remember: (key, ttl, load) => remember(cache, key, ttl, load),
    deletePrefix: async (prefix) => {
      let n = 0;
      for (const key of [...map.keys()]) if (key.startsWith(prefix) && map.delete(key)) n++;
      return n;
    },
    onReconnect: () => {},
    ping: async () => true,
    close: async () => {
      map.clear();
    },
  };
  return cache;
}

export async function remember<T>(
  cache: Cache,
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const hit = await cache.get(key).catch(() => null);
  if (hit !== null) return JSON.parse(hit) as T;
  const value = await load();
  await cache.set(key, JSON.stringify(value), ttlSeconds).catch(() => {});
  return value;
}
