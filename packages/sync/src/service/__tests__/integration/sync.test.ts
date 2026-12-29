import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  addTeamMember,
  createTeam,
  createWorkspace,
  removeTeamMember,
  suspendMember,
  unsuspendMember,
} from "@clyra/commands";
import { createDb, runMigrations, schema } from "@clyra/db";
import {
  type BootstrapLine,
  type MutateResult,
  newId,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
} from "@clyra/domain";
import { serve } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createSyncService } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!url)("sync service", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let base = "";
  let server: Server;
  let service: ReturnType<typeof createSyncService>;
  let owner = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let ops = "";

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }

  const http = async (who: string, path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      ...init,
      headers: { "x-test-user": who, "content-type": "application/json" },
    });

  async function boot(who: string, teams?: string[]) {
    const q = teams ? `&teams=${teams.join(",")}` : "";
    const text = await (await http(who, `/sync/bootstrap?workspaceId=${ws}${q}`)).text();
    return text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as BootstrapLine);
  }

  /** Opens a socket and collects messages; `next(pred)` waits for a matching one. */
  function connect(who: string, cursor: number, opts: { origin?: string; version?: number } = {}) {
    const sock = new WebSocket(
      `${base.replace("http", "ws")}/sync/ws?workspaceId=${ws}&cursor=${cursor}&schemaVersion=${opts.version ?? SYNC_SCHEMA_VERSION}`,
      { headers: { "x-test-user": who, origin: opts.origin ?? "http://app.test" } },
    );
    const seen: ServerMessage[] = [];
    const waiters: Array<{
      pred: (m: ServerMessage) => boolean;
      resolve: (m: ServerMessage) => void;
    }> = [];
    sock.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      seen.push(m);
      for (const w of [...waiters])
        if (w.pred(m)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(m);
        }
    });
    const next = (pred: (m: ServerMessage) => boolean, ms = 3000) =>
      new Promise<ServerMessage>((resolve, reject) => {
        const hit = seen.find(pred);
        if (hit) return resolve(hit);
        waiters.push({ pred, resolve });
        setTimeout(() => reject(new Error("timed out waiting for message")), ms);
      });
    const opened = new Promise<void>((res, rej) => {
      sock.on("open", () => res());
      sock.on("error", rej);
      sock.on("unexpected-response", (_req, r) => rej(new Error(`HTTP ${r.statusCode}`)));
    });
    return { sock, seen, next, opened };
  }

  const mutate = async (who: string, ops: unknown[]) => {
    const clientTxId = newId();
    const res = await http(who, "/sync/mutate", {
      method: "POST",
      body: JSON.stringify({ workspaceId: ws, transactions: [{ clientTxId, ops }] }),
    });
    const { results } = (await res.json()) as { results: MutateResult[] };
    return { clientTxId, result: results[0] as MutateResult };
  };

  const issueOp = (teamId: string, title: string) => ({
    op: "create",
    model: "issue",
    data: {
      id: newId(),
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

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    guest = await makeUser("guest");
    ws =
      (
        await createWorkspace(
          { db, principalId: owner },
          { name: "Sync", urlKey: `sync-${tag}`, logoUrl: null },
        )
      )?.id ?? "";
    eng = (await createTeam({ db, principalId: owner }, ws, { name: "Engineering", key: "ENG" }))
      .id;
    ops = (await createTeam({ db, principalId: owner }, ws, { name: "Ops", key: "OPS" })).id;
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: guest, role: "guest" });

    service = createSyncService({
      db,
      databaseUrl: url,
      allowedOrigins: ["http://app.test"],
      authenticate: async (h) => h.get("x-test-user"),
      log: silent,
    });
    server = serve({ fetch: service.routes.fetch, port: 0 }) as unknown as Server;
    await new Promise<void>((r) => server.once("listening", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    service.hub.attach(server);
    service.hub.start();
    await new Promise((r) => setTimeout(r, 200)); // LISTEN connection up
  });

  afterAll(async () => {
    await service.hub.stop();
    server.close();
    await pool.end();
  });

  it("bootstraps a consistent snapshot with the meta line last", async () => {
    const lines = await boot(owner);
    const meta = lines.at(-1);
    expect(meta && "meta" in meta && meta.meta.schemaVersion).toBe(SYNC_SCHEMA_VERSION);
    const models = new Set(lines.flatMap((l) => ("m" in l ? [l.m] : [])));
    expect(models).toEqual(new Set(["user", "team", "team_member", "workflow_state"]));
  });

  it("streams a mutation to other clients and echoes the client tx id; retries are exactly-once", async () => {
    const meta = (await boot(owner)).at(-1) as Extract<BootstrapLine, { meta: unknown }>;
    const watcher = connect(owner, meta.meta.lastSyncId);
    await watcher.opened;
    const op = issueOp(eng, "Realtime works");
    const { clientTxId, result } = await mutate(owner, [op]);
    expect(result.ok).toBe(true);
    const delta = await watcher.next(
      (m) =>
        m.t === "delta" &&
        m.actions.some((a) => a.model === "issue" && a.clientTxId === clientTxId),
    );
    expect(delta.t === "delta" && delta.lastSyncId).toBeGreaterThanOrEqual(
      result.ok ? result.syncId : 0,
    );

    const again = await http(owner, "/sync/mutate", {
      method: "POST",
      body: JSON.stringify({ workspaceId: ws, transactions: [{ clientTxId, ops: [op] }] }),
    });
    const { results } = (await again.json()) as { results: MutateResult[] };
    expect(results[0]).toEqual(result);
    watcher.sock.close();
  });

  it("rejected transactions roll back and report the command error", async () => {
    const { result } = await mutate(owner, [issueOp(eng, "ok"), issueOp(eng, "")]);
    expect(result).toMatchObject({ ok: false, code: "validation", field: "title" });
  });

  it("filters by sync group, and a group change adds then removes a team live", async () => {
    const meta = (await boot(guest)).at(-1) as Extract<BootstrapLine, { meta: unknown }>;
    expect(meta.meta.groups.some((g) => g.startsWith("team:"))).toBe(false);
    const g = connect(guest, meta.meta.lastSyncId);
    await g.opened;

    await mutate(owner, [issueOp(eng, "hidden from guest")]);
    await g.next((m) => m.t === "delta");
    const leaked = g.seen.some(
      (m) => m.t === "delta" && m.actions.some((a) => a.model === "issue"),
    );
    expect(leaked).toBe(false);

    await addTeamMember({ db, principalId: owner }, ws, eng, { principalId: guest });
    const added = await g.next((m) => m.t === "groups");
    expect(added).toMatchObject({ t: "groups", added: [`team:${eng}`], removed: [] });
    const partial = await boot(guest, [eng]);
    expect(partial.some((l) => "m" in l && l.m === "issue")).toBe(true);
    expect(
      partial.some(
        (l) => "m" in l && l.m === "issue" && (l.d as { teamId: string }).teamId === ops,
      ),
    ).toBe(false);

    const { clientTxId } = await mutate(owner, [issueOp(eng, "now visible")]);
    await g.next((m) => m.t === "delta" && m.actions.some((a) => a.clientTxId === clientTxId));

    await removeTeamMember({ db, principalId: owner }, ws, eng, { principalId: guest });
    const removed = await g.next((m) => m.t === "groups" && m.removed.length > 0);
    expect(removed).toMatchObject({ removed: [`team:${eng}`] });
    g.sock.close();
  });

  it("suspending a member closes their live socket and refuses their bootstrap", async () => {
    const member = await makeUser("suspended");
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: member, role: "member" });
    const meta = (await boot(member)).at(-1) as Extract<BootstrapLine, { meta: unknown }>;
    const c = connect(member, meta.meta.lastSyncId);
    await c.opened;
    const closed = new Promise<number>((r) => c.sock.on("close", (code) => r(code)));
    await suspendMember({ db, principalId: owner }, ws, member);
    expect(await closed).toBe(4003);
    expect((await http(member, `/sync/bootstrap?workspaceId=${ws}`)).status).toBe(404);
    const again = connect(member, 0);
    const refused = new Promise<number>((r) => again.sock.on("close", (code) => r(code)));
    await again.opened.catch(() => {});
    expect(await refused).toBe(4003);
    await unsuspendMember({ db, principalId: owner }, ws, member);
    expect((await http(member, `/sync/bootstrap?workspaceId=${ws}`)).status).toBe(200);
  });

  it("refuses foreign origins, unknown users and old client versions", async () => {
    await expect(connect(owner, 0, { origin: "https://evil.test" }).opened).rejects.toThrow("403");
    await expect(connect("", 0).opened).rejects.toThrow("401");
    const old = connect(owner, 0, { version: SYNC_SCHEMA_VERSION - 1 });
    await old.opened;
    expect(await old.next((m) => m.t === "reload")).toMatchObject({
      schemaVersion: SYNC_SCHEMA_VERSION,
    });
  });

  it("presence lists everyone connected and updates when someone leaves", async () => {
    const head = (await boot(owner)).at(-1) as Extract<BootstrapLine, { meta: unknown }>;
    const a = connect(owner, head.meta.lastSyncId);
    await a.opened;
    await a.next((m) => m.t === "presence" && m.users.includes(owner));
    const b = connect(guest, head.meta.lastSyncId);
    await b.opened;
    const both = [owner, guest].sort();
    await b.next((m) => m.t === "presence" && m.users.join() === both.join());
    await a.next((m) => m.t === "presence" && m.users.join() === both.join());
    b.sock.close();
    await a.next((m) => m.t === "presence" && m.users.join() === owner);
    a.sock.close();
  });

  it("projects: updates and reactions bootstrap with the project; history is for its viewers", async () => {
    const projectId = newId();
    const updateId = newId();
    const body = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
    };
    const { result } = await mutate(owner, [
      { op: "create", model: "project", data: { id: projectId, name: `P ${tag}`, teamIds: [eng] } },
      {
        op: "create",
        model: "project_update",
        data: { id: updateId, projectId, health: "at_risk", body },
      },
      {
        op: "create",
        model: "project_update_reaction",
        data: { id: newId(), updateId, emoji: "👍" },
      },
    ]);
    expect(result.ok).toBe(true);
    const models = (await boot(owner)).flatMap((l) => ("m" in l ? [l.m] : []));
    expect(models).toContain("project_update");
    expect(models).toContain("project_update_reaction");
    expect((await boot(owner, [ops])).some((l) => "m" in l && l.m === "project_update")).toBe(
      false,
    );

    const history = async (who: string) =>
      (
        (await (
          await http(
            who,
            `/sync/batch?workspaceId=${ws}&model=project_history&projectId=${projectId}`,
          )
        ).json()) as { lines: BootstrapLine[] }
      ).lines.flatMap((l) => ("m" in l ? [(l.d as { kind: string }).kind] : []));
    expect(await history(owner)).toEqual(["created"]);
    // The guest isn't on Engineering, so the project and its history are invisible.
    expect(await history(guest)).toEqual([]);
  });
});
