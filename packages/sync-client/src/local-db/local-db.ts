/**
 * The local database (design 04 §4.4): the server-confirmed rows of one workspace, as one user
 * sees them, kept in IndexedDB so a returning visit renders before the network answers.
 *
 * - `clyra_databases` lists every local database (which user, which workspace, which schema), so
 *   signing out or switching accounts can delete them without guessing names.
 * - One database per (user, workspace) holds the rows and a `_meta` record with the sync cursor.
 *   Rows and cursor are written in one transaction, so the cursor never runs ahead of the rows.
 * - Only confirmed rows are stored (ADR-0016 decision 8): optimistic changes live in memory.
 */
import type { Row } from "../replica/index.ts";

const REGISTRY = "clyra_databases";
const ROWS = "rows";
const META = "_meta";
const PREFIX = "clyra_ws:";

export type LocalDbEntry = {
  name: string;
  userId: string;
  workspaceId: string;
  schemaVersion: number;
  openedAt: number;
};

export type LocalMeta = { schemaVersion: number; lastSyncId: number; savedAt: number };

/** Rows grouped by model, as they were last confirmed. */
export type LocalSnapshot = { lastSyncId: number; rows: Map<string, Row[]> };

/** One write: optionally a full replacement, then upserts and deletes, then the new cursor. */
export type LocalWrite = {
  reset?: boolean;
  puts: { model: string; row: Row }[];
  deletes: { model: string; id: string }[];
  lastSyncId: number;
};

export type LocalDbOptions = {
  userId: string;
  workspaceId: string;
  schemaVersion: number;
  /** Defaults to the browser's `indexedDB`. */
  factory?: IDBFactory;
};

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });

function open(factory: IDBFactory, name: string, upgrade: (db: IDBDatabase) => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => upgrade(req.result);
    req.onsuccess = () => {
      const db = req.result;
      // Another tab deleting this database (sign-out) must not wait for us.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(`IndexedDB ${name} is blocked`));
  });
}

const openRegistry = (factory: IDBFactory) =>
  open(factory, REGISTRY, (db) => db.createObjectStore("databases", { keyPath: "name" }));

function remove(factory: IDBFactory, name: string) {
  return new Promise<void>((resolve) => {
    const req = factory.deleteDatabase(name);
    // Blocked means an open connection elsewhere; it closes on versionchange and the delete goes on.
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

export const localDbName = (userId: string, workspaceId: string) =>
  `${PREFIX}${userId}:${workspaceId}`;

const browserFactory = (): IDBFactory | undefined =>
  typeof indexedDB === "undefined" ? undefined : indexedDB;

/** The workspace's local database, or null when this browser has no IndexedDB. */
export async function openLocalDb(opts: LocalDbOptions): Promise<LocalDb | null> {
  const factory = opts.factory ?? browserFactory();
  if (!factory) return null;
  const name = localDbName(opts.userId, opts.workspaceId);
  const registry = await openRegistry(factory);
  try {
    const tx = registry.transaction("databases", "readwrite");
    const store = tx.objectStore("databases");
    const entry: LocalDbEntry = {
      name,
      userId: opts.userId,
      workspaceId: opts.workspaceId,
      schemaVersion: opts.schemaVersion,
      openedAt: Date.now(),
    };
    store.put(entry);
    await committed(tx);
  } finally {
    registry.close();
  }
  const db = await open(factory, name, (d) => {
    d.createObjectStore(ROWS);
    d.createObjectStore(META);
  });
  return new LocalDb(db, opts.schemaVersion);
}

export class LocalDb {
  private readonly db: IDBDatabase;
  private readonly schemaVersion: number;
  constructor(db: IDBDatabase, schemaVersion: number) {
    this.db = db;
    this.schemaVersion = schemaVersion;
  }

  /**
   * Everything stored, or null when there is nothing usable: never bootstrapped, or written by
   * another sync schema (whose rows may not match today's models).
   */
  async load(): Promise<LocalSnapshot | null> {
    const tx = this.db.transaction([ROWS, META], "readonly");
    // Both requests go out before awaiting either, so the transaction can't close in between.
    const [meta, values] = (await Promise.all([
      done(tx.objectStore(META).get("meta")),
      done(tx.objectStore(ROWS).getAll()),
    ])) as [LocalMeta | undefined, { m: string; d: Row }[]];
    if (!meta || meta.schemaVersion !== this.schemaVersion) return null;
    const rows = new Map<string, Row[]>();
    for (const v of values) {
      const list = rows.get(v.m);
      if (list) list.push(v.d);
      else rows.set(v.m, [v.d]);
    }
    return { lastSyncId: meta.lastSyncId, rows };
  }

  /** Apply one write atomically: the rows and the cursor land together or not at all. */
  async write(w: LocalWrite): Promise<void> {
    // Relaxed: a write lost to a crash only means catching up from an older cursor.
    const tx = this.db.transaction([ROWS, META], "readwrite", { durability: "relaxed" });
    const rows = tx.objectStore(ROWS);
    if (w.reset) rows.clear();
    for (const p of w.puts) rows.put({ m: p.model, d: p.row }, [p.model, p.row.id]);
    for (const d of w.deletes) rows.delete([d.model, d.id]);
    const meta: LocalMeta = {
      schemaVersion: this.schemaVersion,
      lastSyncId: w.lastSyncId,
      savedAt: Date.now(),
    };
    tx.objectStore(META).put(meta, "meta");
    await committed(tx);
  }

  close() {
    this.db.close();
  }
}

/** Every local database this browser holds, from the registry. */
export async function listLocalDbs(factory = browserFactory()): Promise<LocalDbEntry[]> {
  if (!factory) return [];
  const registry = await openRegistry(factory);
  try {
    const tx = registry.transaction("databases", "readonly");
    return (await done(tx.objectStore("databases").getAll())) as LocalDbEntry[];
  } finally {
    registry.close();
  }
}

/**
 * Delete local databases: all of them (sign-out), or those of other accounts (`keepUserId`), so
 * nothing of a previous account stays in a shared browser.
 */
export async function deleteLocalDbs(
  opts: { keepUserId?: string; factory?: IDBFactory } = {},
): Promise<void> {
  const factory = opts.factory ?? browserFactory();
  if (!factory) return;
  const doomed = (await listLocalDbs(factory)).filter((e) => e.userId !== opts.keepUserId);
  if (doomed.length === 0) return;
  await Promise.all(doomed.map((e) => remove(factory, e.name)));
  const registry = await openRegistry(factory);
  try {
    const tx = registry.transaction("databases", "readwrite");
    for (const e of doomed) tx.objectStore("databases").delete(e.name);
    await committed(tx);
  } finally {
    registry.close();
  }
}
