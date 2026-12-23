/**
 * Sync spike client: a TanStack DB collection fed by Clyra's sync protocol (ADR-0008).
 *
 * - sync(): NDJSON bootstrap → open WebSocket at the bootstrap cursor → apply deltas.
 * - onInsert/onUpdate/onDelete: enqueue on an ordered outbox; resolve only when the
 *   server's syncId for that transaction has come back through the delta stream
 *   (TanStack DB's "await observation" pattern), so optimistic state never flickers.
 * - The outbox sends one request at a time, in order, and retries while offline instead
 *   of failing, so edits made while disconnected stay applied and replay on reconnect.
 */
import { type CollectionConfig, createCollection } from "@tanstack/db";
import type { Action, MutateResult, MutateTx, Op } from "./server.ts";

export type Issue = {
  id: string;
  team_id: string;
  title: string;
  status: string;
  priority: number;
  assignee: string | null;
  sort_order: string;
};

export type SyncClientOptions = {
  baseUrl: string;
  userId: string;
  workspaceId: string;
};

export class RejectedError extends Error {}

export function createSyncClient(opts: SyncClientOptions) {
  let cursor = 0;
  let ws: WebSocket | null = null;
  let online = true; // simulated network switch for the harness
  let closed = false;
  const waiters: { syncId: number; resolve: () => void }[] = [];
  const stats = { deltasReceived: 0, lastDeltaAt: 0 };

  function observe(syncId: number): Promise<void> {
    if (syncId <= cursor) return Promise.resolve();
    return new Promise((resolve) => waiters.push({ syncId, resolve }));
  }

  function advance(to: number) {
    if (to <= cursor) return;
    cursor = to;
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w && w.syncId <= cursor) {
        w.resolve();
        waiters.splice(i, 1);
      }
    }
  }

  // ---- ordered outbox: one in-flight request, retries while offline
  type Job = { tx: MutateTx; resolve: (r: MutateResult) => void };
  const outbox: Job[] = [];
  let draining = false;

  async function drain() {
    if (draining) return;
    draining = true;
    while (outbox.length && !closed) {
      if (!online) {
        await sleep(50);
        continue;
      }
      const batch = outbox.slice(0, 50);
      try {
        const res = await fetch(`${opts.baseUrl}/sync/mutate?workspace=${opts.workspaceId}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-user": opts.userId },
          body: JSON.stringify({ txs: batch.map((j) => j.tx) }),
        });
        if (!res.ok) throw new Error(`mutate ${res.status}`);
        const { results } = (await res.json()) as { results: MutateResult[] };
        outbox.splice(0, batch.length);
        for (const [i, job] of batch.entries()) job.resolve(results[i] as MutateResult);
      } catch {
        await sleep(100); // network error: keep the jobs, retry (idempotent by clientTxId)
      }
    }
    draining = false;
  }

  function send(tx: MutateTx): Promise<MutateResult> {
    return new Promise((resolve) => {
      outbox.push({ tx, resolve });
      void drain();
    });
  }

  async function persist(clientTxId: string, ops: Op[]) {
    const result = await send({ clientTxId, ops });
    if (!result.ok) throw new RejectedError(result.error); // TanStack DB rolls back
    await observe(result.syncId);
  }

  // ---- collection
  let syncApi: {
    begin: () => void;
    write: (m: { type: "insert" | "update" | "delete"; key?: string; value: Issue }) => void;
    commit: () => void;
  } | null = null;
  /** Server-confirmed rows only (no optimistic overlay). Deltas are applied against this. */
  const synced = new Map<string, Issue>();

  function applyActions(actions: Action[]) {
    if (!syncApi) return;
    const { begin, write, commit } = syncApi;
    begin();
    for (const a of actions) {
      if (a.model === "issue") {
        const existing = synced.get(a.modelId);
        if (a.action === "I") {
          const row = a.data as Issue;
          write(
            existing
              ? { type: "update", key: a.modelId, value: row }
              : { type: "insert", value: row },
          );
          synced.set(a.modelId, row);
        } else if (a.action === "U") {
          if (existing) {
            const row = { ...existing, ...(a.data as Partial<Issue>) };
            write({ type: "update", key: a.modelId, value: row });
            synced.set(a.modelId, row);
          }
        } else if (a.action === "D") {
          if (existing) {
            write({ type: "delete", key: a.modelId, value: existing });
            synced.delete(a.modelId);
          }
        }
      } else if (a.action === "G" && a.data?.removed) {
        // Lost access to a team: drop its issues locally.
        const teamId = String(a.data.teamId);
        for (const [key, row] of synced) {
          if (row.team_id === teamId) {
            write({ type: "delete", key, value: row });
            synced.delete(key);
          }
        }
      }
    }
    commit();
  }

  function connect(onReady?: () => void) {
    if (closed) return;
    const wsUrl = `${opts.baseUrl.replace(/^http/, "ws")}/sync/ws?user=${opts.userId}&workspace=${opts.workspaceId}&cursor=${cursor}`;
    const socket = new WebSocket(wsUrl);
    ws = socket;
    socket.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.t === "delta") {
        stats.deltasReceived += msg.actions.length;
        stats.lastDeltaAt = performance.now();
        if (msg.actions.length) applyActions(msg.actions);
        advance(msg.lastSyncId);
      } else if (msg.t === "ready") {
        advance(msg.lastSyncId);
        onReady?.();
      }
    };
    socket.onclose = () => {
      if (ws === socket) ws = null;
      if (!closed && online) setTimeout(() => connect(), 100);
    };
  }

  const config: CollectionConfig<Issue, string> = {
    id: `issues:${opts.userId}:${Math.random().toString(36).slice(2)}`,
    getKey: (i) => i.id,
    sync: {
      rowUpdateMode: "full",
      sync: ({ begin, write, commit, markReady, fail }) => {
        syncApi = { begin, write, commit };
        void (async () => {
          const res = await fetch(`${opts.baseUrl}/sync/bootstrap?workspace=${opts.workspaceId}`, {
            headers: { "x-user": opts.userId },
          });
          const text = await res.text();
          begin();
          for (const line of text.split("\n")) {
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.m === "issue") {
              write({ type: "insert", value: msg.d as Issue });
              synced.set(msg.d.id, msg.d as Issue);
            } else if (msg.meta) cursor = msg.meta.lastSyncId;
          }
          commit();
          connect(() => markReady());
        })().catch((e) => fail(e as Error));
        return () => {
          closed = true;
          ws?.close();
        };
      },
    },
    onInsert: async ({ transaction }) => {
      await persist(
        transaction.id,
        transaction.mutations.map((m) => ({
          type: "insert",
          model: "issue",
          id: String(m.key),
          data: m.modified as Record<string, unknown>,
        })),
      );
    },
    onUpdate: async ({ transaction }) => {
      await persist(
        transaction.id,
        transaction.mutations.map((m) => ({
          type: "update",
          model: "issue",
          id: String(m.key),
          data: m.changes as Record<string, unknown>,
        })),
      );
    },
    onDelete: async ({ transaction }) => {
      await persist(
        transaction.id,
        transaction.mutations.map((m) => ({ type: "delete", model: "issue", id: String(m.key) })),
      );
    },
  };

  const issues = createCollection(config);

  return {
    issues,
    stats,
    get cursor() {
      return cursor;
    },
    get pending() {
      return outbox.length;
    },
    goOffline() {
      online = false;
      ws?.close();
    },
    goOnline() {
      online = true;
      if (!ws) connect();
      void drain();
    },
    async close() {
      closed = true;
      ws?.close();
      await issues.cleanup();
    },
  };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
