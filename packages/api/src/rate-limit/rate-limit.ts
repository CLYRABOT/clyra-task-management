/**
 * A per-process fixed-window limiter for anonymous endpoints (public documents, DOC21). Each
 * server instance counts on its own, which is enough to stop one client hammering a page; a
 * shared limit would need the cache, which is optional.
 */
export function fixedWindowLimiter(opts: { limit: number; windowMs: number; maxKeys?: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const maxKeys = opts.maxKeys ?? 10_000;
  return (key: string, now = Date.now()): { ok: boolean; retryAfterS: number } => {
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      // Drop expired windows before the map grows past its bound.
      if (hits.size >= maxKeys)
        for (const [k, e] of hits) if (e.resetAt <= now || hits.size >= maxKeys) hits.delete(k);
      entry = { count: 0, resetAt: now + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    return {
      ok: entry.count <= opts.limit,
      retryAfterS: Math.ceil((entry.resetAt - now) / 1000),
    };
  };
}
