/**
 * Browser sync engine (design §5.4, §5.7).
 *
 * - Bootstrap over HTTP (NDJSON), then live deltas over one WebSocket from the bootstrap cursor.
 * - One tab per workspace is the leader (Web Locks): it owns the WebSocket and relays every
 *   message to the other tabs over a BroadcastChannel, so N tabs share one connection.
 * - With a user id, the leader keeps the confirmed rows and cursor in IndexedDB (design 04 §4.4),
 *   and a returning visit starts from them, then catches up over the socket from that cursor.
 * - Writes are optimistic TanStack DB transactions. Their server ops go through an ordered outbox
 *   (one request in flight, retried by clientTxId while offline) and settle only when the
 *   server's syncId has come back through the stream, so the UI never flickers.
 */
import {
  type BootstrapLine,
  type MutateOp,
  type MutateResult,
  newId,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
  type SyncAction,
} from "@clyra/domain";
import { createCollection, createTransaction } from "@tanstack/db";
import { startTimer, timed } from "../perf/index.ts";
import { type RowSource, rowSource } from "../pool/index.ts";
import {
  Replica,
  type Row,
  STORED_MODELS,
  type StoredModel,
  teamsOf,
  type Writer,
} from "../replica/index.ts";
import { SyncRejectedError } from "./errors.ts";
import { createPersister } from "./persist.ts";
import type { Relay, SyncEngineOptions, SyncStatus } from "./types.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createSyncEngine(opts: SyncEngineOptions) {
  const base = opts.baseUrl ?? "";
  const replica = new Replica();
  let cursor = 0;
  const persist =
    opts.userId && opts.indexedDB !== null
      ? createPersister({
          userId: opts.userId,
          workspaceId: opts.workspaceId,
          schemaVersion: SYNC_SCHEMA_VERSION,
          factory: opts.indexedDB,
          replica,
          cursor: () => cursor,
        })
      : null;
  let disposed = false;
  let status: SyncStatus = {
    ready: false,
    connection: "connecting",
    pending: 0,
    isLeader: false,
    online: [],
  };
  const listeners = new Set<() => void>();
  const setStatus = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    for (const l of listeners) l();
  };

  // ---- cursor waiters: a transaction settles when its syncId has been observed
  const waiters: { syncId: number; resolve: () => void }[] = [];
  const observe = (syncId: number) =>
    syncId <= cursor
      ? Promise.resolve()
      : new Promise<void>((resolve) => waiters.push({ syncId, resolve }));
  const advance = (to: number) => {
    if (to <= cursor) return;
    cursor = to;
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w && w.syncId <= cursor) {
        w.resolve();
        waiters.splice(i, 1);
      }
    }
  };

  // ---- HTTP
  async function get(path: string): Promise<Response> {
    const res = await fetch(base + path, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (res.status === 401) {
      opts.onUnauthorized?.();
      throw new Error("unauthorized");
    }
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res;
  }

  async function fetchBootstrap(teams?: string[]) {
    const q = teams ? `&teams=${teams.join(",")}` : "";
    const fetched = startTimer("bootstrap.fetch");
    const text = await (await get(`/sync/bootstrap?workspaceId=${opts.workspaceId}${q}`)).text();
    fetched();
    const lines = timed("bootstrap.parse", () =>
      text
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as BootstrapLine),
    );
    const meta = lines.at(-1);
    if (!meta || !("meta" in meta)) throw new Error("bootstrap: missing meta line");
    if (meta.meta.schemaVersion !== SYNC_SCHEMA_VERSION) opts.onReloadRequired?.();
    return { lines, meta: meta.meta };
  }

  // ---- incoming messages (from our own socket, or relayed by the leader tab)
  let bootstrapping: Promise<void> | null = null;
  let buffered: SyncAction[][] = [];

  let lastPresence: ServerMessage | null = null;

  async function onMessage(msg: ServerMessage) {
    if (msg.t === "presence") {
      lastPresence = msg;
      setStatus({ online: msg.users });
    } else if (msg.t === "delta") {
      if (bootstrapping) {
        buffered.push(msg.actions);
        return;
      }
      timed("delta.apply", () => replica.apply(msg.actions.filter((a) => a.syncId > cursor)));
      advance(msg.lastSyncId);
    } else if (msg.t === "groups") {
      replica.dropTeams(teamsOf(msg.removed));
      const added = teamsOf(msg.added);
      if (added.length) await partialBootstrap(added);
    } else if (msg.t === "invitations") {
      opts.onInvitations?.(msg.scope);
    } else if (msg.t === "rebootstrap") {
      await fullBootstrap();
    } else if (msg.t === "reload") {
      opts.onReloadRequired?.();
    }
  }

  /**
   * Gained access to teams: fetch their data. Deltas arriving meanwhile are held back; afterwards
   * the ones already covered by the snapshot are skipped for those teams only.
   */
  async function partialBootstrap(teams: string[]) {
    const run = (async () => {
      const { lines, meta } = await fetchBootstrap(teams);
      replica.loadSnapshot(lines, teams);
      const addedGroups = new Set(teams.map((t) => `team:${t}`));
      const held = buffered.flat();
      buffered = [];
      bootstrapping = null;
      replica.apply(
        held.filter(
          (a) =>
            a.syncId > cursor &&
            (a.syncId > meta.lastSyncId || !a.groups.some((g) => addedGroups.has(g))),
        ),
      );
      const last = held.at(-1)?.syncId ?? 0;
      advance(Math.max(last, cursor));
    })();
    bootstrapping = run;
    await run.catch(() => {
      bootstrapping = null;
    });
  }

  async function fullBootstrap() {
    const run = (async () => {
      const { lines, meta } = await fetchBootstrap();
      timed("bootstrap.load", () => replica.loadSnapshot(lines));
      cursor = Math.max(cursor, meta.lastSyncId);
      const held = buffered.flat().filter((a) => a.syncId > meta.lastSyncId);
      buffered = [];
      bootstrapping = null;
      replica.apply(held);
      advance(held.at(-1)?.syncId ?? meta.lastSyncId);
      setStatus({ ready: true });
    })();
    bootstrapping = run;
    try {
      await run;
    } catch (err) {
      bootstrapping = null;
      throw err;
    }
  }

  // ---- WebSocket (leader only)
  let socket: WebSocket | null = null;
  let lastSeen = 0;
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(`clyra-sync:${opts.workspaceId}`)
      : null;
  const relay = (r: Relay) => channel?.postMessage(r);

  function connect(attempt = 0) {
    if (disposed) return;
    const wsBase = (base || location.origin).replace(/^http/, "ws");
    const s = new WebSocket(
      `${wsBase}/sync/ws?workspaceId=${opts.workspaceId}&cursor=${cursor}&schemaVersion=${SYNC_SCHEMA_VERSION}`,
    );
    socket = s;
    setStatus({ connection: "connecting" });
    s.onopen = () => {
      attempt = 0;
      lastSeen = Date.now();
      setStatus({ connection: "online" });
      relay({ kind: "leader", online: true });
      void drain();
    };
    s.onmessage = (ev) => {
      lastSeen = Date.now();
      const msg = JSON.parse(String(ev.data)) as ServerMessage;
      if (msg.t === "ping") {
        s.send(JSON.stringify({ t: "pong" }));
        return;
      }
      relay({ kind: "msg", msg });
      void onMessage(msg);
    };
    s.onclose = (ev) => {
      // A socket we already replaced: its close says nothing about the current connection.
      if (socket !== s) return;
      socket = null;
      if (disposed) return;
      setStatus({ connection: "offline", online: [] });
      relay({ kind: "leader", online: false });
      // 4001: new schema version; 4401: this session was revoked (the reload lands on sign-in).
      if (ev.code === 4001 || ev.code === 4401) return opts.onReloadRequired?.();
      if (ev.code === 4003) return opts.onAccessLost?.();
      // Exponential backoff with jitter, capped at 15 s.
      const delay = Math.min(15_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
      // Skip if something (the "online" event) already opened a newer socket meanwhile.
      setTimeout(() => {
        if (!socket) connect(attempt + 1);
      }, delay);
    };
  }

  // The server pings every 25 s; a silent socket for 60 s is dead even if the browser hasn't noticed.
  const watchdog = setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN && Date.now() - lastSeen > 60_000) socket.close();
  }, 10_000);

  // The browser knows about network loss before the socket does (a dead TCP connection can look
  // open for a long time), so react to its events directly: show offline now, reconnect at once.
  const onOnline = () => {
    if (status.isLeader && socket?.readyState !== WebSocket.OPEN) {
      const stale = socket;
      socket = null;
      stale?.close();
      connect();
    }
    void drain();
  };
  const onOffline = () => {
    if (status.isLeader) socket?.close();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
  }

  // ---- leader election
  function becomeLeader() {
    setStatus({ isLeader: true });
    persist?.activate(status.ready);
    // Before the first bootstrap the cursor is 0: start() connects once it knows the snapshot's
    // cursor. A tab that takes over later is already bootstrapped and connects now.
    if (status.ready) connect();
  }

  channel?.addEventListener("message", (ev: MessageEvent<Relay>) => {
    const r = ev.data;
    if (status.isLeader) {
      if (r.kind === "hello") {
        relay({ kind: "leader", online: status.connection === "online" });
        if (lastPresence) relay({ kind: "msg", msg: lastPresence });
      }
      return;
    }
    if (r.kind === "msg") void onMessage(r.msg);
    else if (r.kind === "leader") setStatus({ connection: r.online ? "online" : "offline" });
  });

  let releaseLock: (() => void) | null = null;
  async function elect() {
    if (typeof navigator === "undefined" || !navigator.locks) return becomeLeader();
    await new Promise<void>((started) => {
      void navigator.locks.request(`clyra-sync:${opts.workspaceId}`, async () => {
        becomeLeader();
        started();
        // Hold the lock for the life of this tab; another tab takes over when it closes.
        await new Promise<void>((release) => {
          releaseLock = release;
        });
      });
      // Followers don't wait for the lock to start rendering.
      started();
    });
  }

  // ---- outbox: ordered, one request in flight, idempotent retries
  type Job = { clientTxId: string; ops: MutateOp[]; resolve: (r: MutateResult) => void };
  const outbox: Job[] = [];
  let draining = false;

  async function drain() {
    if (draining) return;
    draining = true;
    let backoff = 500;
    while (outbox.length && !disposed) {
      const batch = outbox.slice(0, 20);
      try {
        const res = await fetch(`${base}/sync/mutate`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: opts.workspaceId,
            transactions: batch.map((j) => ({ clientTxId: j.clientTxId, ops: j.ops })),
          }),
        });
        if (res.status === 401) {
          opts.onUnauthorized?.();
          break;
        }
        if (res.status >= 500 || res.status === 429) throw new Error(`mutate ${res.status}`);
        const body = (await res.json()) as {
          results?: MutateResult[];
          error?: { code: string; message: string };
        };
        outbox.splice(0, batch.length);
        for (const [i, job] of batch.entries()) {
          job.resolve(
            body.results?.[i] ?? {
              clientTxId: job.clientTxId,
              ok: false,
              code: "validation",
              message: body.error?.message ?? "Rejected",
            },
          );
        }
        backoff = 500;
      } catch {
        // Offline or server error: keep the jobs and retry. Same clientTxId ⇒ applied at most once.
        if (status.connection !== "offline" && !navigator.onLine)
          setStatus({ connection: "offline" });
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 15_000);
      }
    }
    draining = false;
  }

  const send = (clientTxId: string, ops: MutateOp[]) =>
    new Promise<MutateResult>((resolve) => {
      outbox.push({ clientTxId, ops, resolve });
      void drain();
    });

  // ---- collections
  function collectionFor<T extends Row>(model: StoredModel) {
    return createCollection<T, string>({
      id: `${opts.workspaceId}:${model}`,
      getKey: (row) => row.id,
      startSync: true,
      gcTime: 0,
      sync: {
        sync: (params) => {
          const writer: Writer = {
            begin: params.begin,
            write: params.write as Writer["write"],
            commit: params.commit,
            markReady: params.markReady,
          };
          replica.attach(model, writer);
          return () => replica.detach(model, writer);
        },
      },
    });
  }

  const collections = Object.fromEntries(
    STORED_MODELS.map((m) => [m, collectionFor<Row>(m)]),
  ) as Record<StoredModel, ReturnType<typeof collectionFor<Row>>>;

  /**
   * Run a local change and its server ops as one transaction. `apply` mutates collections
   * optimistically; if the server rejects, TanStack DB rolls it back and `onReject` fires.
   */
  async function mutate(ops: MutateOp[], apply: () => void): Promise<void> {
    const clientTxId = newId();
    const persist = async () => {
      const roundtrip = startTimer("mutate.roundtrip");
      const result = await send(clientTxId, ops);
      roundtrip();
      if (!result.ok) throw new SyncRejectedError(result.code, result.message, result.field);
      const settle = startTimer("mutate.settle");
      await observe(result.syncId);
      settle();
    };
    setStatus({ pending: status.pending + 1 });
    try {
      const tx = createTransaction({ id: clientTxId, mutationFn: persist });
      tx.mutate(apply);
      // TanStack DB completes a transaction with no local changes without calling mutationFn,
      // so server-only ops (move, restore, view…) are sent here instead.
      if (tx.mutations.length === 0) await persist();
      // Rejects with the mutationFn's error once the optimistic change has been rolled back.
      else await tx.when("settled");
    } catch (err) {
      const rejected =
        err instanceof SyncRejectedError ? err : new SyncRejectedError("internal", "Change failed");
      opts.onReject?.(rejected);
      throw rejected;
    } finally {
      setStatus({ pending: Math.max(0, status.pending - 1) });
    }
  }

  async function batch(query: string) {
    const res = await get(`/sync/batch?workspaceId=${opts.workspaceId}&${query}`);
    return ((await res.json()) as { lines: BootstrapLine[] }).lines;
  }

  /** Render from what the last leader stored; the socket then streams what happened since. */
  async function loadLocal() {
    const read = startTimer("local.read");
    const local = await persist?.load();
    read();
    if (!local || disposed) return;
    const lines: BootstrapLine[] = [];
    for (const [m, rows] of local.rows) for (const d of rows) lines.push({ m, d } as BootstrapLine);
    timed("local.load", () => replica.loadSnapshot(lines));
    cursor = local.lastSyncId;
    setStatus({ ready: true });
  }

  async function start() {
    // Followers subscribe to the channel (above) before bootstrapping, so nothing is missed.
    await elect();
    if (!status.isLeader) relay({ kind: "hello" });
    // The leader starts from the local database when it has one. Followers take a snapshot from
    // the server instead: the leader relays only what arrives from now on, and the stored cursor
    // may be older than that.
    if (status.isLeader && persist) await loadLocal();
    if (persist) replica.listener = persist.listener;
    for (let attempt = 0; !disposed && !status.ready; attempt++) {
      try {
        await fullBootstrap();
        break;
      } catch (err) {
        if ((err as Error).message === "unauthorized") return;
        setStatus({ connection: "offline" });
        await sleep(Math.min(15_000, 500 * 2 ** attempt));
      }
    }
    if (status.isLeader && !socket) connect();
  }

  void start();

  // One row source per model, made on first use (design 04 §4.2).
  const sources = new Map<StoredModel, RowSource<Row>>();
  function source<R extends Row = Row>(model: StoredModel): RowSource<R> {
    let s = sources.get(model);
    if (!s) {
      s = rowSource<Row>(collections[model]);
      sources.set(model, s);
    }
    return s as unknown as RowSource<R>;
  }

  return {
    collections,
    source,
    mutate,
    batch,
    getStatus: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Server-confirmed rows (no optimistic state). */
    confirmed: (model: StoredModel) => replica.rows.get(model) ?? new Map<string, Row>(),
    /** Resolves once the changes so far are in the local database (tests, and before sign-out). */
    localSaved: async () => {
      await persist?.settled();
    },
    dispose() {
      disposed = true;
      clearInterval(watchdog);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
      socket?.close(1000);
      channel?.close();
      releaseLock?.();
      persist?.close();
      for (const s of sources.values()) s.dispose();
      for (const c of Object.values(collections)) void c.cleanup();
    },
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
