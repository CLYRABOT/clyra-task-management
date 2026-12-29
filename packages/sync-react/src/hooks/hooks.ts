/**
 * React reads of the object pool (design 04 §4.8). Each hook subscribes to one model's row source
 * and wakes its component only when a row it shows changed, so an edit re-renders the components
 * that display that row, not every component that reads the model.
 */
import type { RowSource } from "@clyra/sync-client";
import { useCallback, useRef, useSyncExternalStore } from "react";

type AnyRow = { id: string };

/** Same items in the same order: a re-run that found the same rows changes nothing. */
export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

const sameValue = <T>(a: T, b: T) =>
  Array.isArray(a) && Array.isArray(b) ? sameItems(a, b) : Object.is(a, b);

/** One row by id; undefined while it isn't in the pool. Wakes only when this row changes. */
export function useRow<R extends AnyRow>(
  source: RowSource<R>,
  id: string | null | undefined,
): R | undefined {
  const subscribe = useCallback(
    (wake: () => void) =>
      source.subscribe((ids) => {
        if (id && ids.has(id)) wake();
      }),
    [source, id],
  );
  const read = () => (id ? source.get(id) : undefined);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * A value computed from all rows of a model (a filtered list, a count, a lookup). It is recomputed
 * after each change to the model, and the component re-renders only when the result differs: for
 * arrays, when an item or the order changed. Pass `isEqual` for other shapes (maps, objects).
 */
export function useRows<R extends AnyRow, T>(
  source: RowSource<R>,
  select: (rows: readonly R[]) => T,
  deps: readonly unknown[],
  isEqual: (a: T, b: T) => boolean = sameValue,
): T {
  const cache = useRef<{
    source: RowSource<R>;
    version: number;
    deps: readonly unknown[];
    value: T;
  }>(null);
  const latest = useRef({ select, isEqual });
  latest.current = { select, isEqual };

  const read = () => {
    const c = cache.current;
    const version = source.version();
    if (c && c.source === source && c.version === version && sameItems(c.deps, deps))
      return c.value;
    const next = latest.current.select(source.rows());
    const value =
      c && c.source === source && latest.current.isEqual(c.value, next) ? c.value : next;
    cache.current = { source, version, deps, value };
    return value;
  };
  const subscribe = useCallback((wake: () => void) => source.subscribe(() => wake()), [source]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The rows whose `field` equals `value` (a team's issues, an issue's sub-issues), through the
 * source's index: it wakes only when one of those rows, or a row entering or leaving the set,
 * changes. Order is not defined; sort the result where it matters.
 */
export function useRowsBy<R extends AnyRow>(
  source: RowSource<R>,
  field: keyof R & string,
  value: unknown,
): readonly R[] {
  const cache = useRef<{
    source: RowSource<R>;
    field: string;
    value: unknown;
    ids: ReadonlySet<string>;
    rows: readonly R[];
    stale: boolean;
  }>(null);

  const read = () => {
    const c = cache.current;
    if (c && !c.stale && c.source === source && c.field === field && Object.is(c.value, value))
      return c.rows;
    const ids = source.idsBy(field, value);
    const rows: R[] = [];
    for (const id of ids) {
      const row = source.get(id);
      if (row) rows.push(row);
    }
    const kept = c && sameItems(c.rows, rows) ? c.rows : rows;
    cache.current = { source, field, value, ids: new Set(ids), rows: kept, stale: false };
    return kept;
  };
  const subscribe = useCallback(
    (wake: () => void) =>
      source.subscribe((changed) => {
        const c = cache.current;
        const now = source.idsBy(field, value);
        for (const id of changed) {
          if (now.has(id) || c?.ids.has(id)) {
            if (c) c.stale = true;
            wake();
            return;
          }
        }
      }),
    [source, field, value],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The rows with these ids, in this order, skipping ones the pool doesn't hold (a related issue, a
 * parent): wakes only when one of them changes.
 */
export function useRowsByIds<R extends AnyRow>(
  source: RowSource<R>,
  ids: readonly string[],
): readonly R[] {
  const key = ids.join(",");
  const cache = useRef<{ source: RowSource<R>; key: string; rows: readonly R[]; stale: boolean }>(
    null,
  );
  const read = () => {
    const c = cache.current;
    if (c && !c.stale && c.source === source && c.key === key) return c.rows;
    const rows: R[] = [];
    for (const id of ids) {
      const row = source.get(id);
      if (row) rows.push(row);
    }
    const kept = c && sameItems(c.rows, rows) ? c.rows : rows;
    cache.current = { source, key, rows: kept, stale: false };
    return kept;
  };
  const subscribe = useCallback(
    (wake: () => void) => {
      const wanted = new Set(key ? key.split(",") : []);
      return source.subscribe((changed) => {
        for (const id of changed)
          if (wanted.has(id)) {
            if (cache.current) cache.current.stale = true;
            wake();
            return;
          }
      });
    },
    [source, key],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/** Same keys with equal values (`isEqual`, by default Object.is): for count and lookup maps. */
export function sameMap<K, V>(
  a: ReadonlyMap<K, V>,
  b: ReadonlyMap<K, V>,
  isEqual: (x: V, y: V) => boolean = Object.is,
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (!b.has(k)) return false;
    if (!isEqual(v, b.get(k) as V)) return false;
  }
  return true;
}

/** Two flat objects with the same own fields and values, e.g. `{ total, done }` counts. */
export function sameFields<T extends object>(a: T, b: T): boolean {
  if (a === b) return true;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is(a[k as keyof T], b[k as keyof T]));
}
