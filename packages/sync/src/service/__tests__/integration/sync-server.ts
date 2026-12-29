/**
 * Fixtures for sync service integration tests: a running sync server on a random port, workspaces
 * with people in named roles, and a client per person that speaks bootstrap, batch, mutate and the
 * live socket. Every workspace and email is tagged, so test files can share one database.
 */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createTeam, createWorkspace } from "@clyra/commands";
import { createDb, runMigrations, schema } from "@clyra/db";
import {
  type BootstrapLine,
  type MutateResult,
  newId,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
} from "@clyra/domain";
import { serve } from "@hono/node-server";
import WebSocket from "ws";
import { createSyncService } from "../../index.ts";

export const ALLOWED_ORIGIN = "http://app.test";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

export type Meta = Extract<BootstrapLine, { meta: unknown }>;
export type Row = Extract<BootstrapLine, { m: string }>;
export type SyncServer = Awaited<ReturnType<typeof aSyncServer>>;
export type Workspace = Awaited<ReturnType<SyncServer["aWorkspace"]>>;
export type Client = ReturnType<SyncServer["client"]>;
export type Role = "member" | "guest";

/** The op that creates an issue in a team, as the browser sends it. */
export const createIssueOp = (teamId: string, title: string, id = newId()) => ({
  op: "create",
  model: "issue",
  data: {
    id,
    teamId,
    title,
    description: null,
    stateId: null,
    assigneeId: null,
    priority: 0,
    estimate: null,
    labelIds: [],
    parentId: null,
    dueDate: null,
  },
});

/** The ids of the rows of one model. */
export const idsOf = (rows: Row[], model: string) =>
  rows.filter((r) => r.m === model).map((r) => (r.d as { id: string }).id);

/** Starts a sync service that trusts the `x-test-user` header as the signed-in user. */
export async function aSyncServer(url: string) {
  await runMigrations(url);
  const { db, pool } = createDb(url);
  const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const service = createSyncService({
    db,
    databaseUrl: url,
    allowedOrigins: [ALLOWED_ORIGIN],
    authenticate: async (h) => h.get("x-test-user"),
    log: silent,
  });
  const server = serve({ fetch: service.routes.fetch, port: 0 }) as unknown as Server;
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  service.hub.attach(server);
  service.hub.start();
  await new Promise((r) => setTimeout(r, 200)); // the hub's LISTEN connection is up
  const sockets: WebSocket[] = [];

  /** A signed-up user who belongs to no workspace. */
  async function anOutsider(name = "Outsider") {
    const id = newId();
    const email = `${name.toLowerCase().replace(/\W+/g, ".")}.${tag}.${id.slice(-6)}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }

  /** What one person sees of one workspace through the sync surface. */
  function client(who: string, workspaceId: string) {
    const request = (path: string, init: RequestInit = {}) =>
      fetch(base + path, {
        ...init,
        headers: { "x-test-user": who, "content-type": "application/json" },
      });

    async function bootstrap(teams?: string[]) {
      const q = teams ? `&teams=${teams.join(",")}` : "";
      const res = await request(`/sync/bootstrap?workspaceId=${workspaceId}${q}`);
      if (res.status !== 200) throw new Error(`bootstrap answered ${res.status}`);
      const lines = (await res.text())
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as BootstrapLine);
      return { lines, rows: lines.filter((l): l is Row => "m" in l), meta: lines.at(-1) as Meta };
    }

    async function batch(query: string) {
      const res = await request(`/sync/batch?workspaceId=${workspaceId}&${query}`);
      return {
        status: res.status,
        lines: res.ok ? ((await res.json()) as { lines: Row[] }).lines : [],
      };
    }

    async function mutate(ops: unknown[], clientTxId = newId()) {
      const res = await request("/sync/mutate", {
        method: "POST",
        body: JSON.stringify({ workspaceId, transactions: [{ clientTxId, ops }] }),
      });
      if (res.status !== 200) throw new Error(`mutate answered ${res.status}`);
      const { results } = (await res.json()) as { results: MutateResult[] };
      return results[0] as MutateResult;
    }

    /** Opens a live socket at `cursor` and collects what it receives. */
    function connect(cursor: number, opts: { origin?: string; version?: number } = {}) {
      const sock = new WebSocket(
        `${base.replace("http", "ws")}/sync/ws?workspaceId=${workspaceId}&cursor=${cursor}&schemaVersion=${opts.version ?? SYNC_SCHEMA_VERSION}`,
        { headers: { "x-test-user": who, origin: opts.origin ?? ALLOWED_ORIGIN } },
      );
      sockets.push(sock);
      const seen: ServerMessage[] = [];
      sock.on("message", (raw) => seen.push(JSON.parse(String(raw)) as ServerMessage));
      const opened = new Promise<void>((res, rej) => {
        sock.on("open", () => res());
        sock.on("error", rej);
        sock.on("unexpected-response", (_req, r) => rej(new Error(`HTTP ${r.statusCode}`)));
      });
      const closed = new Promise<number>((r) => sock.on("close", (code) => r(code)));
      /** Waits for a message matching `pred`, counting those received from index `from` on. */
      const next = async (pred: (m: ServerMessage) => boolean, ms = 3000, from = 0) => {
        const end = Date.now() + ms;
        for (;;) {
          const hit = seen.slice(from).find(pred);
          if (hit) return hit;
          if (Date.now() > end) throw new Error("timed out waiting for message");
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      /** Waits until `cond` holds for what was received so far. */
      const until = (cond: () => boolean, ms = 3000) => next(() => cond(), ms);
      const actions = () => seen.flatMap((m) => (m.t === "delta" ? m.actions : []));
      return { sock, seen, opened, closed, next, until, actions };
    }

    /** A live socket opened at the current head, so it receives only what happens next. */
    async function watch() {
      const { meta } = await bootstrap();
      const live = connect(meta.meta.lastSyncId);
      await live.opened;
      return live;
    }

    return { id: who, request, bootstrap, batch, mutate, connect, watch };
  }

  /** A workspace owned by a new user; add people and teams with the returned helpers. */
  async function aWorkspace(name = "Acme") {
    const owner = await anOutsider(`${name} Owner`);
    const ws = await createWorkspace(
      { db, principalId: owner },
      { name, urlKey: `s-${tag}-${newId().slice(-8)}`, logoUrl: null },
    );
    if (!ws) throw new Error("workspace was not created");
    const workspaceId = ws.id;

    /** Someone who joined the workspace with the given role. */
    async function aPerson(personName: string, role: Role = "member") {
      const id = await anOutsider(personName);
      await db.insert(schema.member).values({ id: newId(), workspaceId, principalId: id, role });
      return id;
    }

    /** A team created by the owner, who is its first member. */
    async function aTeam(teamName: string, key: string, opts: { private?: boolean } = {}) {
      return (
        await createTeam({ db, principalId: owner }, workspaceId, { name: teamName, key, ...opts })
      ).id;
    }

    /** An issue the owner created through `/sync/mutate`. */
    async function anIssue(teamId: string, title = "Fix login redirect", id = newId()) {
      const result = await client(owner, workspaceId).mutate([createIssueOp(teamId, title, id)]);
      if (!result.ok) throw new Error(`issue was not created: ${result.code}`);
      return id;
    }

    return {
      id: workspaceId,
      owner,
      ownerCtx: { db, principalId: owner },
      aPerson,
      aTeam,
      anIssue,
      as: (who: string) => client(who, workspaceId),
    };
  }

  async function stop() {
    for (const s of sockets) s.close();
    await service.hub.stop();
    server.close();
    await pool.end();
  }

  return { db, tag, anOutsider, aWorkspace, client, stop };
}
