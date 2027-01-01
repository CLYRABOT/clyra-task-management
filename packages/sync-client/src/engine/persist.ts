/**
 * Keeps the local database in step with the replica (design 04 §4.4). Only the leader tab writes:
 * it is the one that receives the stream, so its replica and cursor are the ones to keep.
 *
 * Changes are gathered for a short moment and written as one IndexedDB transaction together with
 * the cursor they bring the replica to. A failed write is atomic, so the database stays at the
 * older, consistent point; the next write then rewrites everything.
 */
import {
  type LocalDb,
  type LocalSnapshot,
  type LocalWrite,
  openLocalDb,
} from "../local-db/index.ts";
import type { Replica, ReplicaListener, Row, StoredModel } from "../replica/index.ts";

/** Long enough to fold a burst of deltas into one write, short enough to lose little on close. */
const FLUSH_MS = 100;

export type PersisterOptions = {
  userId: string;
  workspaceId: string;
  schemaVersion: number;
  factory?: IDBFactory;
  replica: Replica;
  cursor: () => number;
};

export function createPersister(opts: PersisterOptions) {
  let db: Promise<LocalDb | null> | null = null;
  const database = () => {
    db ??= openLocalDb(opts).catch(() => null);
    return db;
  };

  let active = false;
  let closed = false;
  let reset = false;
  const puts = new Map<string, { model: StoredModel; row: Row }>();
  const deletes = new Map<string, { model: StoredModel; id: string }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();

  const schedule = () => {
    if (timer || closed) return;
    timer = setTimeout(() => {
      timer = null;
      writing = writing.then(flush);
    }, FLUSH_MS);
  };

  async function flush() {
    if (closed || (!reset && puts.size === 0 && deletes.size === 0)) return;
    const w: LocalWrite = { puts: [], deletes: [], lastSyncId: opts.cursor() };
    if (reset) {
      w.reset = true;
      for (const [model, rows] of opts.replica.rows)
        for (const row of rows.values()) w.puts.push({ model, row });
    } else {
      w.puts = [...puts.values()];
      w.deletes = [...deletes.values()];
    }
    reset = false;
    puts.clear();
    deletes.clear();
    const local = await database();
    if (!local || closed) return;
    try {
      await local.write(w);
    } catch {
      // Quota, or the database was deleted under us: start over with everything next time.
      reset = true;
    }
  }

  const listener: ReplicaListener = {
    reset() {
      if (!active) return;
      reset = true;
      puts.clear();
      deletes.clear();
      schedule();
    },
    changed(model, msgs) {
      if (!active) return;
      if (!reset) {
        for (const msg of msgs) {
          if (msg.type === "delete") {
            const key = `${model}:${msg.key}`;
            puts.delete(key);
            deletes.set(key, { model, id: msg.key });
          } else {
            const key = `${model}:${msg.value.id}`;
            deletes.delete(key);
            puts.set(key, { model, row: msg.value });
          }
        }
      }
      schedule();
    },
  };

  return {
    listener,
    /** What the last leader stored, or null (none, another schema, or no IndexedDB). */
    async load(): Promise<LocalSnapshot | null> {
      const local = await database();
      return local ? local.load().catch(() => null) : null;
    },
    /**
     * This tab became the leader. One that takes over with data already loaded writes all of it:
     * the previous leader may have closed before its last changes were written.
     */
    activate(loaded: boolean) {
      active = true;
      if (loaded) listener.reset();
    },
    /** Resolves once everything gathered so far has been written. */
    async settled() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        writing = writing.then(flush);
      }
      await writing;
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      void db?.then((local) => local?.close());
    },
  };
}

export type Persister = ReturnType<typeof createPersister>;
