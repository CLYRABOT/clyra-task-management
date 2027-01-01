/**
 * Timings of the engine's own work (bootstrap, deltas, writes), kept in memory for the dev overlay
 * and the CE1 measurements (design 04 §10). Cheap enough to stay on in production: a few numbers
 * per event, no allocation on the hot path beyond one entry.
 */

export type PerfName =
  | "bootstrap.fetch"
  | "bootstrap.parse"
  | "bootstrap.load"
  | "local.read"
  | "local.load"
  | "delta.apply"
  | "mutate.roundtrip"
  | "mutate.settle"
  | (string & {});

export type PerfStat = {
  count: number;
  last: number;
  max: number;
  total: number;
  recent: number[];
};

const KEEP = 50;
const stats = new Map<string, PerfStat>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, PerfStat> = new Map();
let notifying = false;

function changed() {
  if (notifying) return;
  notifying = true;
  queueMicrotask(() => {
    notifying = false;
    snapshot = new Map([...stats].map(([k, v]) => [k, { ...v, recent: [...v.recent] }]));
    for (const l of listeners) l();
  });
}

/** Record that `name` took `ms`. */
export function record(name: PerfName, ms: number) {
  let s = stats.get(name);
  if (!s) {
    s = { count: 0, last: 0, max: 0, total: 0, recent: [] };
    stats.set(name, s);
  }
  s.count++;
  s.last = ms;
  s.total += ms;
  if (ms > s.max) s.max = ms;
  s.recent.push(ms);
  if (s.recent.length > KEEP) s.recent.shift();
  changed();
}

/** Time a synchronous piece of work. */
export function timed<T>(name: PerfName, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    record(name, performance.now() - start);
  }
}

/** Start a timer; call the result to record it. */
export function startTimer(name: PerfName): () => number {
  const start = performance.now();
  return () => {
    const ms = performance.now() - start;
    record(name, ms);
    return ms;
  };
}

/** The recorded timings, a new object after each change (fits useSyncExternalStore). */
export function perfSnapshot(): ReadonlyMap<string, PerfStat> {
  return snapshot;
}

export function subscribePerf(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function resetPerf() {
  stats.clear();
  changed();
}

/** Median of the recent timings, for display. */
export function recentMedian(s: PerfStat): number {
  const sorted = [...s.recent].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
