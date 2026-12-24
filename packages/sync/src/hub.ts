import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { loadActor, syncGroupsFor } from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import {
  SESSION_REVOKED_CHANNEL,
  SESSION_REVOKED_CLOSE,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
  type SyncAction,
} from "@clyra/domain";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import pg from "pg";
import { type WebSocket, WebSocketServer } from "ws";
import { oldestRetainedSyncId } from "./bootstrap.ts";

type Log = {
  info: (o: object, m: string) => void;
  warn: (o: object, m: string) => void;
  error: (o: object, m: string) => void;
};

/** Ping interval (design §5.5): under Cloudflare's ~100 s idle timeout, and finds dead peers. */
const PING_MS = 25_000;
/** A connection further behind than this re-bootstraps instead of replaying the log. */
const MAX_CATCH_UP = 5_000;
/** A node that stops announcing its presence for this long is considered gone. */
const PRESENCE_TTL_MS = 60_000;

/** Close a connection whose unsent buffer grows past this; it resumes from its cursor. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

/**
 * Who a request belongs to: a principal id, or that plus the session it came with and how that
 * session signed in (checked against workspace sign-in restrictions).
 */
export type Identity =
  | string
  | { principalId: string; sessionId: string | null; loginMethod?: string | null | undefined }
  | null;

export type Who = { principalId: string; sessionId: string | null; loginMethod?: string | null };

export const identityOf = (id: Identity): Who | null =>
  !id
    ? null
    : typeof id === "string"
      ? { principalId: id, sessionId: null }
      : id.principalId
        ? id
        : null;

/** The membership-check form of an identity: the sign-in method only when there is a session. */
export const actorOf = (who: Who) =>
  who.loginMethod === undefined
    ? who.principalId
    : { principalId: who.principalId, loginMethod: who.loginMethod };

type Conn = {
  ws: WebSocket;
  principalId: string;
  /** The sign-in session behind the socket, so revoking it can close the socket. */
  sessionId: string | null;
  who: Who;
  workspaceId: string;
  groups: Set<string>;
  cursor: number;
  ready: boolean;
  queue: SyncAction[];
  alive: boolean;
  /** Deliveries to one connection run in order. */
  chain: Promise<void>;
};

const toAction = (r: typeof schema.syncAction.$inferSelect): SyncAction => ({
  syncId: r.syncId,
  model: r.model as SyncAction["model"],
  modelId: r.modelId,
  action: r.action as SyncAction["action"],
  groups: r.syncGroups,
  data: (r.data as Record<string, unknown> | null) ?? null,
  clientTxId: r.clientTxId,
});

export type SyncHub = ReturnType<typeof createSyncHub>;

/**
 * Live delta stream (design §5.5). One LISTEN connection per process: on NOTIFY the new actions
 * of that workspace are read once, then filtered per connection by sync groups.
 */
export function createSyncHub(deps: {
  db: Database;
  databaseUrl: string;
  log: Log;
  /** Resolve the signed-in principal from the upgrade request's cookies. */
  authenticate: (headers: Headers) => Promise<Identity>;
  /** The app's origin. Browsers send cookies on cross-site WebSocket upgrades, so check it. */
  allowedOrigins: string[];
}) {
  const { db, log } = deps;
  const conns = new Set<Conn>();
  const lastFetched = new Map<string, number>();
  const fanoutChains = new Map<string, Promise<void>>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  let listener: pg.Client | null = null;
  let stopped = false;

  // ---- presence: who is connected, across every node. Each node announces its own users per
  // workspace over NOTIFY (on change and every ping interval); entries expire if a node dies.
  const nodeId = randomUUID();
  const remote = new Map<string, Map<string, { users: string[]; at: number }>>();
  const lastSent = new Map<string, string>();

  const localUsers = (workspaceId: string) => [
    ...new Set([...conns].filter((c) => c.workspaceId === workspaceId).map((c) => c.principalId)),
  ];

  function presenceOf(workspaceId: string): string[] {
    const all = new Set(localUsers(workspaceId));
    const now = Date.now();
    for (const [node, entry] of remote.get(workspaceId) ?? []) {
      if (now - entry.at > PRESENCE_TTL_MS) remote.get(workspaceId)?.delete(node);
      else for (const u of entry.users) all.add(u);
    }
    return [...all].sort();
  }

  /** Push the merged list to this node's connections, only when it changed. */
  function pushPresence(workspaceId: string, force = false) {
    const users = presenceOf(workspaceId);
    const key = users.join(",");
    if (!force && lastSent.get(workspaceId) === key) return;
    lastSent.set(workspaceId, key);
    for (const c of conns)
      if (c.workspaceId === workspaceId && c.ready) send(c, { t: "presence", users });
  }

  async function announce(workspaceId: string) {
    // NOTIFY payloads cap at 8 KB; 200 ids fit comfortably. Bigger rooms show the first 200.
    const payload = JSON.stringify({
      node: nodeId,
      ws: workspaceId,
      users: localUsers(workspaceId).slice(0, 200),
    });
    await db.execute(sql`select pg_notify('presence', ${payload})`).catch(() => {});
  }

  function presenceChanged(workspaceId: string) {
    pushPresence(workspaceId);
    void announce(workspaceId);
  }

  function onRemotePresence(raw: string) {
    try {
      const msg = JSON.parse(raw) as { node: string; ws: string; users: string[] };
      if (msg.node === nodeId || !lastFetched.has(msg.ws)) return;
      const byNode = remote.get(msg.ws) ?? new Map();
      byNode.set(msg.node, { users: msg.users, at: Date.now() });
      remote.set(msg.ws, byNode);
      pushPresence(msg.ws);
    } catch {
      // ignore malformed payloads
    }
  }

  const send = (c: Conn, msg: ServerMessage) => {
    if (c.ws.readyState !== c.ws.OPEN) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      c.ws.close(4008, "too far behind");
      return;
    }
    c.ws.send(JSON.stringify(msg));
  };

  async function deliver(c: Conn, actions: SyncAction[]) {
    const out: SyncAction[] = [];
    let cursor = c.cursor;
    for (const a of actions) {
      if (a.syncId <= cursor) continue;
      if (a.action === "G" && a.groups.some((g) => c.groups.has(g))) {
        // Visibility changed: flush what came before under the old groups, then switch.
        if (out.length) send(c, { t: "delta", actions: out.splice(0), lastSyncId: cursor });
        const before = c.groups;
        try {
          c.groups = new Set(syncGroupsFor(await loadActor(db, c.workspaceId, actorOf(c.who))));
        } catch {
          c.ws.close(4003, "no longer a member");
          return;
        }
        const added = [...c.groups].filter((g) => !before.has(g));
        const removed = [...before].filter((g) => !c.groups.has(g));
        cursor = a.syncId;
        if (added.length || removed.length)
          send(c, { t: "groups", added, removed, syncId: a.syncId });
        continue;
      }
      if (a.groups.some((g) => c.groups.has(g))) out.push(a);
      cursor = a.syncId;
    }
    c.cursor = cursor;
    // The cursor always advances, even when nothing was visible, so clients can await their tx.
    send(c, { t: "delta", actions: out, lastSyncId: cursor });
  }

  const enqueue = (c: Conn, actions: SyncAction[]) => {
    c.chain = c.chain
      .then(() => deliver(c, actions))
      .catch((err) => log.error({ err }, "sync deliver failed"));
  };

  async function fanout(workspaceId: string) {
    const from = lastFetched.get(workspaceId);
    if (from === undefined) return; // nobody connected to this workspace on this node
    const rows = await db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.workspaceId, workspaceId), gt(schema.syncAction.syncId, from)),
      )
      .orderBy(asc(schema.syncAction.syncId))
      .limit(MAX_CATCH_UP);
    if (rows.length === 0) return;
    const actions = rows.map(toAction);
    lastFetched.set(workspaceId, actions.at(-1)?.syncId ?? from);
    for (const c of conns) {
      if (c.workspaceId !== workspaceId) continue;
      if (c.ready) enqueue(c, actions);
      else c.queue.push(...actions);
    }
    if (rows.length === MAX_CATCH_UP) scheduleFanout(workspaceId);
  }

  function scheduleFanout(workspaceId: string) {
    const prev = fanoutChains.get(workspaceId) ?? Promise.resolve();
    const next = prev
      .then(() => fanout(workspaceId))
      .catch((err) => log.error({ err }, "sync fanout failed"));
    fanoutChains.set(workspaceId, next);
  }

  async function listen() {
    while (!stopped) {
      try {
        const client = new pg.Client({ connectionString: deps.databaseUrl });
        await client.connect();
        await client.query("LISTEN sync");
        await client.query("LISTEN presence");
        await client.query(`LISTEN ${SESSION_REVOKED_CHANNEL}`);
        listener = client;
        client.on("notification", (msg) => {
          if (msg.channel === "presence") return onRemotePresence(msg.payload ?? "");
          if (msg.channel === SESSION_REVOKED_CHANNEL) return closeSession(msg.payload ?? "");
          const workspaceId = (msg.payload ?? "").split(":")[0];
          if (workspaceId) scheduleFanout(workspaceId);
        });
        // After a reconnect, pick up anything committed while we weren't listening.
        for (const ws of lastFetched.keys()) scheduleFanout(ws);
        await new Promise<void>((resolve) => {
          client.on("error", () => resolve());
          client.on("end", () => resolve());
        });
        listener = null;
        if (!stopped) log.warn({}, "sync LISTEN connection lost; reconnecting");
      } catch (err) {
        log.warn({ err: (err as Error).message }, "sync LISTEN connect failed; retrying");
      }
      if (!stopped) await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async function open(ws: WebSocket, who: Who, workspaceId: string, cursor: number) {
    const { principalId } = who;
    const actor = await loadActor(db, workspaceId, actorOf(who));
    const c: Conn = {
      ws,
      principalId,
      sessionId: who.sessionId,
      who,
      workspaceId,
      groups: new Set(syncGroupsFor(actor)),
      cursor,
      ready: false,
      queue: [],
      alive: true,
      chain: Promise.resolve(),
    };
    // Register before reading the backlog so nothing committed in between is missed.
    conns.add(c);
    ws.on("close", () => {
      conns.delete(c);
      presenceChanged(workspaceId);
    });
    ws.on("pong", () => {
      c.alive = true;
    });
    ws.on("message", () => {
      c.alive = true;
    });
    const [head] = await db
      .select({ last: schema.workspace.lastSyncId })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId));
    if (!lastFetched.has(workspaceId)) lastFetched.set(workspaceId, head?.last ?? 0);

    const oldest = await oldestRetainedSyncId(db, workspaceId);
    if ((head?.last ?? 0) - cursor > MAX_CATCH_UP || (cursor > 0 && oldest > cursor + 1)) {
      send(c, {
        t: "rebootstrap",
        reason: cursor > 0 && oldest > cursor + 1 ? "cursor_too_old" : "too_far_behind",
      });
      ws.close(4000, "rebootstrap");
      return;
    }
    const backlog = await db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.workspaceId, workspaceId), gt(schema.syncAction.syncId, cursor)),
      )
      .orderBy(asc(schema.syncAction.syncId));
    enqueue(c, backlog.map(toAction));
    c.ready = true;
    if (c.queue.length) enqueue(c, c.queue.splice(0));
    // The newcomer gets the current list; everyone else hears about the newcomer.
    send(c, { t: "presence", users: presenceOf(workspaceId) });
    presenceChanged(workspaceId);
  }

  const revokedListeners = new Set<(sessionId: string) => void>();
  /** A session was revoked (on any node): close its sockets here and tell other services. */
  function closeSession(sessionId: string) {
    if (!sessionId) return;
    for (const c of conns)
      if (c.sessionId === sessionId) c.ws.close(SESSION_REVOKED_CLOSE, "session revoked");
    for (const fn of revokedListeners) fn(sessionId);
  }

  const pinger = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
      send(c, { t: "ping" });
    }
    // Heartbeat so other nodes keep our users, and expire nodes that went quiet.
    for (const workspaceId of new Set([...conns].map((c) => c.workspaceId))) {
      void announce(workspaceId);
      pushPresence(workspaceId);
    }
  }, PING_MS);
  pinger.unref();

  return {
    start() {
      void listen();
    },

    /** Attach to the HTTP server: upgrades on /sync/ws are authenticated, then handed to `open`. */
    attach(server: Server) {
      server.on("upgrade", async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        const url = new URL(req.url ?? "/", "http://local");
        if (url.pathname !== "/sync/ws") return;
        const reject = (status: number, text: string) => {
          socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
        };
        const origin = req.headers.origin;
        if (origin && !deps.allowedOrigins.includes(origin)) return reject(403, "Forbidden");
        try {
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers))
            if (typeof v === "string") headers.set(k, v);
          const who = identityOf(await deps.authenticate(headers));
          if (!who) return reject(401, "Unauthorized");
          const workspaceId = url.searchParams.get("workspaceId") ?? "";
          const cursor = Number(url.searchParams.get("cursor") ?? "0");
          const version = Number(url.searchParams.get("schemaVersion") ?? "0");
          if (!/^[0-9a-f-]{36}$/i.test(workspaceId) || !Number.isSafeInteger(cursor) || cursor < 0)
            return reject(400, "Bad Request");
          wss.handleUpgrade(req, socket, head, (ws) => {
            if (version !== SYNC_SCHEMA_VERSION) {
              ws.send(
                JSON.stringify({
                  t: "reload",
                  schemaVersion: SYNC_SCHEMA_VERSION,
                } satisfies ServerMessage),
              );
              ws.close(4001, "schema version");
              return;
            }
            open(ws, who, workspaceId, cursor).catch((err) => {
              const code = (err as { code?: string }).code;
              // A sign-in method the workspace refuses ends the socket like a lost membership.
              const notMember = code === "not_found" || code === "login_method_not_allowed";
              if (!notMember) log.error({ err }, "sync connection failed");
              ws.close(notMember ? 4003 : 1011, notMember ? "not a member" : "error");
            });
          });
        } catch (err) {
          log.error({ err }, "sync upgrade failed");
          reject(500, "Internal Server Error");
        }
      });
    },

    connections: () => conns.size,

    /** Called with each revoked session id this node hears about (collab closes its sockets). */
    onSessionRevoked(fn: (sessionId: string) => void) {
      revokedListeners.add(fn);
      return () => revokedListeners.delete(fn);
    },

    async stop() {
      stopped = true;
      clearInterval(pinger);
      for (const c of conns) c.ws.close(1001, "server shutting down");
      await listener?.end().catch(() => {});
    },
  };
}
