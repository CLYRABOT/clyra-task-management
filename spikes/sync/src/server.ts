/**
 * Sync spike server (ADR-0002). Implements design §5:
 * - per-workspace gapless sync_id via `UPDATE workspace SET last_sync_id = ...` (row lock = ordering point)
 * - NDJSON bootstrap from a REPEATABLE READ snapshot
 * - idempotent batched mutations
 * - WebSocket deltas, fanned out from Postgres LISTEN/NOTIFY and filtered by sync groups
 *
 * Auth is faked with an `x-user` header / `user` query param. Spike code: not production.
 */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import pg from "pg";
import { type WebSocket, WebSocketServer } from "ws";

export type Action = {
  syncId: number;
  model: string;
  modelId: string;
  action: "I" | "U" | "D" | "G";
  groups: string[];
  data: Record<string, unknown> | null;
  clientTxId: string | null;
};

export type Op =
  | { type: "insert"; model: "issue"; id: string; data: Record<string, unknown> }
  | { type: "update"; model: "issue"; id: string; data: Record<string, unknown> }
  | { type: "delete"; model: "issue"; id: string };

export type MutateTx = { clientTxId: string; ops: Op[] };
export type MutateResult =
  | { clientTxId: string; ok: true; syncId: number }
  | { clientTxId: string; ok: false; error: string };

const ISSUE_FIELDS = ["title", "status", "priority", "assignee", "sort_order"] as const;

type Conn = {
  ws: WebSocket;
  userId: string;
  workspaceId: string;
  groups: Set<string>;
  cursor: number;
  ready: boolean;
  queue: Action[];
};

function rowToAction(r: Record<string, unknown>): Action {
  return {
    syncId: Number(r.sync_id),
    model: String(r.model),
    modelId: String(r.model_id),
    action: r.action as Action["action"],
    groups: r.sync_groups as string[],
    data: (r.data as Record<string, unknown> | null) ?? null,
    clientTxId: (r.client_tx_id as string | null) ?? null,
  };
}

export async function createSyncServer(opts: { databaseUrl: string; port?: number }) {
  const pool = new pg.Pool({
    connectionString: opts.databaseUrl,
    max: 20,
    options: "-c search_path=spike",
  });

  const conns = new Set<Conn>();
  const lastFetched = new Map<string, number>(); // per workspace, highest sync_id read by fan-out

  async function groupsFor(userId: string): Promise<Set<string>> {
    const { rows } = await pool.query("SELECT team_id FROM membership WHERE user_id = $1", [
      userId,
    ]);
    return new Set([`user:${userId}`, ...rows.map((r) => `team:${r.team_id}`)]);
  }

  function visible(conn: Conn, a: Action) {
    return a.groups.some((g) => conn.groups.has(g));
  }

  /** Send actions to one connection in order, updating its groups when it sees a group change. */
  async function deliver(conn: Conn, actions: Action[]) {
    const out: Action[] = [];
    let cursor = conn.cursor;
    for (const a of actions) {
      if (a.syncId <= cursor) continue;
      if (a.action === "G" && a.groups.includes(`user:${conn.userId}`)) {
        conn.groups = await groupsFor(conn.userId);
      }
      if (visible(conn, a)) out.push(a);
      cursor = a.syncId;
    }
    conn.cursor = cursor;
    // Always tell the client the new cursor, even when nothing was visible to it.
    if (conn.ws.readyState === conn.ws.OPEN && cursor > 0) {
      conn.ws.send(JSON.stringify({ t: "delta", actions: out, lastSyncId: cursor }));
    }
  }

  // ---- fan-out: one LISTEN connection; read new actions once per workspace, filter per connection
  const listener = new pg.Client({ connectionString: opts.databaseUrl });
  await listener.connect();
  await listener.query("SET search_path = spike");
  await listener.query("LISTEN sync");
  // Start fan-out at each workspace's current head instead of replaying history.
  for (const r of (await pool.query("SELECT id, last_sync_id FROM workspace")).rows) {
    lastFetched.set(r.id, Number(r.last_sync_id));
  }
  let fanoutChain = Promise.resolve();
  listener.on("notification", (msg) => {
    const [workspaceId] = (msg.payload ?? "").split(":");
    if (!workspaceId) return;
    fanoutChain = fanoutChain.then(() => fanout(workspaceId)).catch((e) => console.error(e));
  });

  async function fanout(workspaceId: string) {
    const from = lastFetched.get(workspaceId) ?? 0;
    const { rows } = await pool.query(
      "SELECT * FROM sync_action WHERE workspace_id = $1 AND sync_id > $2 ORDER BY sync_id",
      [workspaceId, from],
    );
    if (rows.length === 0) return;
    const actions = rows.map(rowToAction);
    lastFetched.set(workspaceId, actions.at(-1)?.syncId ?? from);
    for (const conn of conns) {
      if (conn.workspaceId !== workspaceId) continue;
      if (!conn.ready) conn.queue.push(...actions);
      else await deliver(conn, actions);
    }
  }

  // ---- HTTP
  const app = new Hono();

  app.get("/sync/bootstrap", async (c) => {
    const userId = c.req.header("x-user") ?? "";
    const workspaceId = c.req.query("workspace") ?? "";
    const client = await pool.connect();
    return stream(c, async (s) => {
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const ws = await client.query("SELECT last_sync_id FROM workspace WHERE id = $1", [
          workspaceId,
        ]);
        const lastSyncId = Number(ws.rows[0]?.last_sync_id ?? 0);
        const groups = await client.query("SELECT team_id FROM membership WHERE user_id = $1", [
          userId,
        ]);
        const teamIds = groups.rows.map((r) => r.team_id);
        const issues = await client.query(
          "SELECT id, team_id, title, status, priority, assignee, sort_order FROM issue WHERE team_id = ANY($1)",
          [teamIds],
        );
        await client.query("COMMIT");
        let buf = "";
        for (const row of issues.rows) {
          buf += `${JSON.stringify({ m: "issue", d: row })}\n`;
          if (buf.length > 64_000) {
            await s.write(buf);
            buf = "";
          }
        }
        buf += `${JSON.stringify({ meta: { lastSyncId, teams: teamIds } })}\n`;
        await s.write(buf);
      } finally {
        client.release();
      }
    });
  });

  app.post("/sync/mutate", async (c) => {
    const userId = c.req.header("x-user") ?? "";
    const workspaceId = c.req.query("workspace") ?? "";
    const body = (await c.req.json()) as { txs: MutateTx[] };
    const results: MutateResult[] = [];
    for (const tx of body.txs) results.push(await applyTx(userId, workspaceId, tx));
    return c.json({ results });
  });

  /** Spike-only admin endpoint: remove a user from a team and emit a group change. */
  app.post("/spike/revoke", async (c) => {
    const { userId, teamId, workspaceId } = (await c.req.json()) as {
      userId: string;
      teamId: string;
      workspaceId: string;
    };
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM membership WHERE user_id = $1 AND team_id = $2", [
        userId,
        teamId,
      ]);
      const r = await client.query(
        "UPDATE workspace SET last_sync_id = last_sync_id + 1 WHERE id = $1 RETURNING last_sync_id",
        [workspaceId],
      );
      await client.query(
        "INSERT INTO sync_action (workspace_id, sync_id, model, model_id, action, sync_groups, data) VALUES ($1,$2,'membership',$3,'G',$4,$5)",
        [
          workspaceId,
          r.rows[0].last_sync_id,
          teamId,
          [`user:${userId}`],
          { removed: `team:${teamId}`, teamId },
        ],
      );
      await client.query("SELECT pg_notify('sync', $1)", [
        `${workspaceId}:${r.rows[0].last_sync_id}`,
      ]);
      await client.query("COMMIT");
      return c.json({ ok: true });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  });

  async function applyTx(userId: string, workspaceId: string, tx: MutateTx): Promise<MutateResult> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const dup = await client.query(
        "SELECT sync_id FROM client_tx WHERE workspace_id = $1 AND client_tx_id = $2",
        [workspaceId, tx.clientTxId],
      );
      if (dup.rows[0]) {
        await client.query("COMMIT");
        return { clientTxId: tx.clientTxId, ok: true, syncId: Number(dup.rows[0].sync_id) };
      }
      const teams = new Set(
        (
          await client.query("SELECT team_id FROM membership WHERE user_id = $1", [userId])
        ).rows.map((r) => r.team_id as string),
      );
      const pending: Omit<Action, "syncId">[] = [];
      for (const op of tx.ops) {
        if (op.type === "insert") {
          const d = op.data;
          if (!teams.has(String(d.team_id))) throw new Error("forbidden: not a member of team");
          const row = await client.query(
            `INSERT INTO issue (id, workspace_id, team_id, title, status, priority, assignee, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             RETURNING id, team_id, title, status, priority, assignee, sort_order`,
            [
              op.id,
              workspaceId,
              d.team_id,
              d.title,
              d.status,
              d.priority ?? 0,
              d.assignee ?? null,
              d.sort_order,
            ],
          );
          pending.push({
            model: "issue",
            modelId: op.id,
            action: "I",
            groups: [`team:${d.team_id}`],
            data: row.rows[0],
            clientTxId: tx.clientTxId,
          });
        } else {
          // Row lock on the issue: concurrent writers to one issue serialize here.
          const cur = await client.query("SELECT team_id FROM issue WHERE id = $1 FOR UPDATE", [
            op.id,
          ]);
          const teamId = cur.rows[0]?.team_id as string | undefined;
          if (!teamId) throw new Error("not_found");
          if (!teams.has(teamId)) throw new Error("forbidden: not a member of team");
          if (op.type === "delete") {
            await client.query("DELETE FROM issue WHERE id = $1", [op.id]);
            pending.push({
              model: "issue",
              modelId: op.id,
              action: "D",
              groups: [`team:${teamId}`],
              data: null,
              clientTxId: tx.clientTxId,
            });
          } else {
            const fields = ISSUE_FIELDS.filter((f) => f in op.data);
            if (fields.length === 0) continue;
            const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(", ");
            await client.query(`UPDATE issue SET ${sets}, updated_at = now() WHERE id = $1`, [
              op.id,
              ...fields.map((f) => op.data[f]),
            ]);
            const data = Object.fromEntries(fields.map((f) => [f, op.data[f]]));
            pending.push({
              model: "issue",
              modelId: op.id,
              action: "U",
              groups: [`team:${teamId}`],
              data,
              clientTxId: tx.clientTxId,
            });
          }
        }
      }
      // Ordering point: this row lock serializes sync_id assignment per workspace (design §5.3).
      const n = Math.max(pending.length, 1);
      const r = await client.query(
        "UPDATE workspace SET last_sync_id = last_sync_id + $2 WHERE id = $1 RETURNING last_sync_id",
        [workspaceId, n],
      );
      const last = Number(r.rows[0].last_sync_id);
      let id = last - n;
      for (const a of pending) {
        id += 1;
        await client.query(
          "INSERT INTO sync_action (workspace_id, sync_id, model, model_id, action, sync_groups, data, client_tx_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [workspaceId, id, a.model, a.modelId, a.action, a.groups, a.data, a.clientTxId],
        );
      }
      await client.query(
        "INSERT INTO client_tx (workspace_id, client_tx_id, sync_id) VALUES ($1,$2,$3)",
        [workspaceId, tx.clientTxId, last],
      );
      // Delivered at COMMIT, so listeners never see uncommitted actions.
      await client.query("SELECT pg_notify('sync', $1)", [`${workspaceId}:${last}`]);
      await client.query("COMMIT");
      return { clientTxId: tx.clientTxId, ok: true, syncId: last };
    } catch (e) {
      await client.query("ROLLBACK");
      return { clientTxId: tx.clientTxId, ok: false, error: (e as Error).message };
    } finally {
      client.release();
    }
  }

  // ---- WebSocket
  const server = serve({ fetch: app.fetch, port: opts.port ?? 0 }) as Server;
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== "/sync/ws") return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => void onConnect(ws, url));
  });

  async function onConnect(ws: WebSocket, url: URL) {
    const conn: Conn = {
      ws,
      userId: url.searchParams.get("user") ?? "",
      workspaceId: url.searchParams.get("workspace") ?? "",
      groups: new Set(),
      cursor: Number(url.searchParams.get("cursor") ?? 0),
      ready: false,
      queue: [],
    };
    // Register first (buffering), then catch up from the DB: no gap between catch-up and live.
    conns.add(conn);
    ws.on("close", () => conns.delete(conn));
    const ping = setInterval(() => ws.readyState === ws.OPEN && ws.ping(), 25_000);
    ws.on("close", () => clearInterval(ping));
    conn.groups = await groupsFor(conn.userId);
    const { rows } = await pool.query(
      "SELECT * FROM sync_action WHERE workspace_id = $1 AND sync_id > $2 ORDER BY sync_id",
      [conn.workspaceId, conn.cursor],
    );
    await deliver(conn, rows.map(rowToAction));
    conn.ready = true;
    const queued = conn.queue.splice(0);
    if (queued.length) await deliver(conn, queued);
    ws.send(JSON.stringify({ t: "ready", lastSyncId: conn.cursor }));
  }

  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    pool,
    async close() {
      for (const c of conns) c.ws.terminate();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
      await listener.end();
      await pool.end();
    },
  };
}
