/**
 * The object pool's read side (design 04 §4.2): one row source per model, over a TanStack DB
 * collection today. Readers get rows by id, all rows, or ids by an indexed field, and hear which
 * ids changed, so a React component wakes only for the rows it shows. If the store moves to our
 * own pool (option B, 03 §5), only this adapter changes; the hooks in @clyra/sync-react stay.
 */

/** What the adapter needs from a collection; a TanStack DB collection fits. */
export type CollectionLike<R> = {
  get(key: string): R | undefined;
  readonly toArray: R[];
  subscribeChanges(cb: (changes: { key: string | number }[]) => void): { unsubscribe(): void };
};

export type RowSource<R extends { id: string } = { id: string } & Record<string, unknown>> = {
  /** The row as the UI shows it (optimistic changes included); the same object until it changes. */
  get(id: string): R | undefined;
  /** Every row; the same array until something in this model changes. */
  rows(): readonly R[];
  /** Ids of the rows whose `field` equals `value`. The index is built on first use, then kept current. */
  idsBy(field: keyof R & string, value: unknown): ReadonlySet<string>;
  /** Hear each batch of changes, with the ids that changed. Indexes are current when it fires. */
  subscribe(listener: (ids: ReadonlySet<string>) => void): () => void;
  /** Goes up on every change; cheap to compare. */
  version(): number;
  dispose(): void;
};

type Index = { byValue: Map<unknown, Set<string>>; valueOf: Map<string, unknown> };

const EMPTY: ReadonlySet<string> = new Set();

export function rowSource<R extends { id: string }>(collection: CollectionLike<R>): RowSource<R> {
  const listeners = new Set<(ids: ReadonlySet<string>) => void>();
  const indexes = new Map<string, Index>();
  let all: readonly R[] | null = null;
  let version = 0;

  const place = (index: Index, id: string, value: unknown) => {
    let ids = index.byValue.get(value);
    if (!ids) {
      ids = new Set();
      index.byValue.set(value, ids);
    }
    ids.add(id);
    index.valueOf.set(id, value);
  };

  const reindex = (index: Index, field: string, id: string) => {
    const row = collection.get(id) as Record<string, unknown> | undefined;
    const had = index.valueOf.has(id);
    const before = index.valueOf.get(id);
    const after = row?.[field];
    if (had && row && Object.is(before, after)) return;
    if (had) {
      const ids = index.byValue.get(before);
      ids?.delete(id);
      if (ids?.size === 0) index.byValue.delete(before);
      index.valueOf.delete(id);
    }
    if (row) place(index, id, after);
  };

  const subscription = collection.subscribeChanges((changes) => {
    const ids = new Set(changes.map((c) => String(c.key)));
    if (ids.size === 0) return;
    version++;
    all = null;
    for (const [field, index] of indexes) for (const id of ids) reindex(index, field, id);
    for (const l of listeners) l(ids);
  });

  return {
    get: (id) => collection.get(id),
    rows() {
      all ??= collection.toArray;
      return all;
    },
    idsBy(field, value) {
      let index = indexes.get(field);
      if (!index) {
        index = { byValue: new Map(), valueOf: new Map() };
        for (const row of collection.toArray)
          place(index, row.id, (row as Record<string, unknown>)[field]);
        indexes.set(field, index);
      }
      return index.byValue.get(value) ?? EMPTY;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => version,
    dispose() {
      subscription.unsubscribe();
      listeners.clear();
      indexes.clear();
    },
  };
}

/** A source with no rows, for a workspace whose engine isn't open yet. */
export function emptySource<R extends { id: string }>(): RowSource<R> {
  const none: readonly R[] = [];
  return {
    get: () => undefined,
    rows: () => none,
    idsBy: () => EMPTY,
    subscribe: () => () => {},
    version: () => 0,
    dispose: () => {},
  };
}

/**
 * Several workspaces' sources read as one, for lookups that only know a row id (ids are unique
 * across workspaces). Disposing it leaves the parts alone: their engines own them.
 */
export function combineSources<R extends { id: string }>(parts: RowSource<R>[]): RowSource<R> {
  if (parts.length === 1 && parts[0]) return parts[0];
  let all: readonly R[] | null = null;
  let seen = -1;
  const versionNow = () => parts.reduce((n, p) => n + p.version(), 0);
  return {
    get(id) {
      for (const p of parts) {
        const row = p.get(id);
        if (row) return row;
      }
      return undefined;
    },
    rows() {
      const v = versionNow();
      if (!all || v !== seen) {
        all = parts.flatMap((p) => p.rows());
        seen = v;
      }
      return all;
    },
    idsBy(field, value) {
      const sets = parts.map((p) => p.idsBy(field, value)).filter((s) => s.size > 0);
      if (sets.length <= 1) return sets[0] ?? EMPTY;
      return new Set(sets.flatMap((s) => [...s]));
    },
    subscribe(listener) {
      const offs = parts.map((p) => p.subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
    version: versionNow,
    dispose: () => {},
  };
}
