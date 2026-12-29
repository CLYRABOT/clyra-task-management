import {
  type BootstrapLine,
  type MutateResult,
  newId,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
  type SyncAction,
} from "@clyra/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "../../../replica/index.ts";
import { createSyncEngine, type SyncEngineOptions, SyncRejectedError } from "../../index.ts";

/** A WebSocket the test drives: `open()`, `push(msg)`, and `close(code)` from the server side. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  get cursor() {
    return Number(new URL(this.url).searchParams.get("cursor"));
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  push(msg: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000) {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code });
  }
}

const T1 = newId();
const T2 = newId();
const ME = newId();
const issue = (id: string, teamId = T1, title = id): Row => ({ id, teamId, title });

type Mutate = (body: {
  transactions: { clientTxId: string; ops: unknown[] }[];
}) => Response | Promise<Response>;

/** The server side of fetch: bootstrap snapshots, batches and mutations, with a request log. */
function fakeServer() {
  const state = {
    lastSyncId: 5,
    rows: [
      { m: "team", d: { id: T1 } },
      { m: "issue", d: issue("a") },
    ] as BootstrapLine[],
    requests: [] as string[],
    mutations: [] as { clientTxId: string; ops: unknown[] }[],
    bootstrapStatus: 200,
    mutate: null as Mutate | null,
  };
  const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://app.test");
    state.requests.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    if (url.pathname === "/sync/bootstrap") {
      if (state.bootstrapStatus !== 200) return new Response("", { status: state.bootstrapStatus });
      const teams = url.searchParams.get("teams")?.split(",");
      const rows = teams
        ? state.rows.filter((l) => "m" in l && teams.includes(String(l.d.teamId ?? l.d.id)))
        : state.rows;
      const meta: BootstrapLine = {
        meta: {
          lastSyncId: state.lastSyncId,
          groups: [],
          schemaVersion: SYNC_SCHEMA_VERSION,
          principalId: ME,
        },
      };
      return new Response([...rows, meta].map((l) => JSON.stringify(l)).join("\n"));
    }
    if (url.pathname === "/sync/mutate") {
      const body = JSON.parse(String(init?.body));
      state.mutations.push(...body.transactions);
      if (state.mutate) return state.mutate(body);
      return json({
        results: body.transactions.map((t: { clientTxId: string }) => ({
          clientTxId: t.clientTxId,
          ok: true,
          syncId: ++state.lastSyncId,
        })),
      });
    }
    if (url.pathname === "/sync/batch") return json({ lines: [] });
    return new Response("", { status: 404 });
  });
  return { state, fetch, json };
}

const action = (
  syncId: number,
  model: SyncAction["model"],
  kind: SyncAction["action"],
  data: Row | null,
  extra: Partial<SyncAction> = {},
): SyncAction => ({
  syncId,
  model,
  modelId: data?.id ?? "",
  action: kind,
  groups: [`team:${T1}`],
  data,
  clientTxId: null,
  ...extra,
});

/** Lets pending promises and the engine's async message handling run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("sync engine", () => {
  let server: ReturnType<typeof fakeServer>;
  const engines: ReturnType<typeof createSyncEngine>[] = [];

  beforeEach(() => {
    FakeSocket.all = [];
    server = fakeServer();
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", server.fetch);
    vi.stubGlobal("location", { origin: "http://app.test" });
  });

  afterEach(() => {
    for (const e of engines.splice(0)) e.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** A started engine with its socket open; each test gets its own workspace (own leader lock). */
  async function started(opts: Partial<SyncEngineOptions> = {}) {
    const engine = createSyncEngine({ workspaceId: newId(), ...opts });
    engines.push(engine);
    await vi.waitFor(() => expect(engine.getStatus().ready).toBe(true));
    const sock = FakeSocket.all.at(-1);
    if (!sock) throw new Error("no socket");
    sock.open();
    await flush();
    return { engine, sock };
  }

  const rejectAll = () => {
    server.state.mutate = (body) =>
      server.json({
        results: body.transactions.map(
          (t): MutateResult => ({
            clientTxId: t.clientTxId,
            ok: false,
            code: "validation",
            message: "Required",
            field: "title",
          }),
        ),
      });
  };

  /** A local change, for transactions that need one (TanStack DB skips empty ones). */
  const rename = (engine: ReturnType<typeof createSyncEngine>, title: string) => () =>
    engine.collections.issue.update("a", (d) => {
      d.title = title;
    });

  const confirmedIds = (engine: ReturnType<typeof createSyncEngine>, model: "issue" | "team") =>
    [...engine.confirmed(model).keys()].sort();

  it("bootstraps, becomes leader and goes online", async () => {
    const { engine } = await started();
    expect(confirmedIds(engine, "issue")).toEqual(["a"]);
    expect(engine.getStatus()).toMatchObject({ ready: true, isLeader: true, connection: "online" });
    expect(engine.collections.issue.get("a")).toMatchObject({ title: "a" });
  });

  it("applies live deltas and skips actions the snapshot already covers", async () => {
    const { engine, sock } = await started();
    sock.push({
      t: "delta",
      lastSyncId: 7,
      actions: [
        action(4, "issue", "I", issue("old")),
        action(6, "issue", "I", issue("b")),
        action(7, "issue", "U", { id: "a", title: "renamed" }),
      ],
    });
    await flush();
    expect(confirmedIds(engine, "issue")).toEqual(["a", "b"]);
    expect(engine.confirmed("issue").get("a")).toMatchObject({ title: "renamed", teamId: T1 });
  });

  it("answers server pings and records presence", async () => {
    const { engine, sock } = await started();
    sock.push({ t: "ping" });
    sock.push({ t: "presence", users: [ME] });
    await flush();
    expect(sock.sent).toContainEqual({ t: "pong" });
    expect(engine.getStatus().online).toEqual([ME]);
  });

  it("shows a change at once and settles it only when its syncId comes back on the stream", async () => {
    const { engine, sock } = await started();
    let settled = false;
    const id = newId();
    const done = engine
      .mutate([{ op: "create", model: "issue", data: { id, teamId: T1, title: "new" } }], () =>
        engine.collections.issue.insert(issue(id, T1, "new")),
      )
      .then(() => {
        settled = true;
      });
    expect(engine.collections.issue.get(id)).toMatchObject({ title: "new" });
    expect(engine.getStatus().pending).toBe(1);
    await vi.waitFor(() => expect(server.state.mutations).toHaveLength(1));
    await flush();
    expect(settled).toBe(false);
    const tx = server.state.mutations[0];
    sock.push({
      t: "delta",
      lastSyncId: 6,
      actions: [action(6, "issue", "I", issue(id, T1, "new"), { clientTxId: tx?.clientTxId })],
    });
    await done;
    expect(engine.getStatus().pending).toBe(0);
    expect(engine.collections.issue.get(id)).toMatchObject({ title: "new" });
  });

  it("rolls back a rejected change and reports the server's error", async () => {
    const { engine } = await started();
    rejectAll();
    const id = newId();
    const run = engine.mutate([{ op: "create", model: "issue", data: { id } }], () =>
      engine.collections.issue.insert(issue(id)),
    );
    await expect(run).rejects.toBeInstanceOf(SyncRejectedError);
    await expect(run).rejects.toMatchObject({ code: "validation", field: "title" });
    expect(engine.collections.issue.get(id)).toBeUndefined();
    expect(engine.getStatus().pending).toBe(0);
  });

  // tx.when("settled") rejects on failure; onReject (the app's toast) must still fire.
  it("calls onReject when the server rejects a change", async () => {
    const onReject = vi.fn();
    const { engine } = await started({ onReject });
    rejectAll();
    const id = newId();
    await engine
      .mutate([{ op: "create", model: "issue", data: { id } }], () =>
        engine.collections.issue.insert(issue(id)),
      )
      .catch(() => {});
    expect(onReject).toHaveBeenCalledOnce();
  });

  // TanStack DB never calls mutationFn for a transaction without local changes.
  it("sends ops that change nothing locally", async () => {
    const { engine, sock } = await started();
    const run = engine.mutate([{ op: "restore", model: "document", id: newId() }], () => {});
    await vi.waitFor(() => expect(server.state.mutations).toHaveLength(1), { timeout: 500 });
    sock.push({ t: "delta", lastSyncId: 6, actions: [] });
    await run;
  });

  it("treats a 400 without results as a rejection rather than retrying forever", async () => {
    const { engine } = await started();
    server.state.mutate = () =>
      server.json({ error: { code: "validation", message: "Malformed mutation request" } }, 400);
    const run = engine.mutate(
      [{ op: "update", model: "issue", id: "a", data: {} }],
      rename(engine, "x"),
    );
    await expect(run).rejects.toMatchObject({ message: "Malformed mutation request" });
    expect(server.state.mutations).toHaveLength(1);
  });

  it("retries a failed request with the same clientTxId, in order", async () => {
    const { engine, sock } = await started();
    let calls = 0;
    server.state.mutate = (body) => {
      calls++;
      if (calls === 1) return new Response("", { status: 503 });
      return server.json({
        results: body.transactions.map((t, i) => ({
          clientTxId: t.clientTxId,
          ok: true,
          syncId: 6 + i,
        })),
      });
    };
    const first = engine.mutate(
      [{ op: "update", model: "issue", id: "a", data: {} }],
      rename(engine, "1"),
    );
    const second = engine.mutate(
      [{ op: "update", model: "issue", id: "a", data: {} }],
      rename(engine, "2"),
    );
    await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3000 });
    const ids = server.state.mutations.map((m) => m.clientTxId);
    // Attempt 1 carried both jobs (or the first); the retry resends the same ids, in order.
    expect(new Set(ids).size).toBe(2);
    expect(ids.slice(-2)).toEqual([...new Set(ids)]);
    sock.push({ t: "delta", lastSyncId: 7, actions: [] });
    await Promise.all([first, second]);
  });

  it("drops a team's rows when access is removed and fetches a team when added", async () => {
    server.state.rows.push({ m: "team", d: { id: T2 } }, { m: "issue", d: issue("c", T2) });
    const { engine, sock } = await started();
    expect(confirmedIds(engine, "issue")).toEqual(["a", "c"]);

    sock.push({ t: "groups", added: [], removed: [`team:${T2}`], syncId: 5 });
    await flush();
    expect(confirmedIds(engine, "issue")).toEqual(["a"]);
    expect(confirmedIds(engine, "team")).toEqual([T1]);

    server.state.lastSyncId = 9;
    sock.push({ t: "groups", added: [`team:${T2}`], removed: [], syncId: 5 });
    // A delta the partial snapshot already contains, sent while it loads, isn't applied twice.
    sock.push({
      t: "delta",
      lastSyncId: 8,
      actions: [action(8, "issue", "D", null, { modelId: "c", groups: [`team:${T2}`] })],
    });
    await vi.waitFor(() =>
      expect(server.state.requests.some((r) => r.includes(`teams=${T2}`))).toBe(true),
    );
    await flush();
    expect(confirmedIds(engine, "issue")).toEqual(["a", "c"]);
  });

  it("re-bootstraps when the server asks, keeping deltas newer than the snapshot", async () => {
    const { engine, sock } = await started();
    server.state.rows = [
      { m: "team", d: { id: T1 } },
      { m: "issue", d: issue("z") },
    ];
    server.state.lastSyncId = 20;
    sock.push({ t: "rebootstrap", reason: "too_far_behind" });
    await flush();
    expect(confirmedIds(engine, "issue")).toEqual(["z"]);
  });

  it("reports a session that ended, a newer server and lost access", async () => {
    const onUnauthorized = vi.fn();
    server.state.bootstrapStatus = 401;
    const engine = createSyncEngine({ workspaceId: newId(), onUnauthorized });
    engines.push(engine);
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
    expect(engine.getStatus().ready).toBe(false);

    server.state.bootstrapStatus = 200;
    const onReloadRequired = vi.fn();
    const onAccessLost = vi.fn();
    const a = await started({ onReloadRequired, onAccessLost });
    a.sock.push({ t: "reload", schemaVersion: SYNC_SCHEMA_VERSION + 1 });
    await flush();
    expect(onReloadRequired).toHaveBeenCalledOnce();
    a.sock.close(4003);
    expect(onAccessLost).toHaveBeenCalledOnce();
    expect(a.engine.getStatus().connection).toBe("offline");

    const b = await started({ onReloadRequired });
    b.sock.close(4001);
    expect(onReloadRequired).toHaveBeenCalledTimes(2);
  });

  it("reconnects after a dropped socket from its current cursor", async () => {
    const { sock } = await started();
    sock.push({ t: "delta", lastSyncId: 12, actions: [] });
    await flush();
    vi.useFakeTimers();
    sock.close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    const next = FakeSocket.all.at(-1);
    expect(next).not.toBe(sock);
    expect(next?.cursor).toBe(12);
  });

  it("connects only after the first bootstrap, from the snapshot's cursor", async () => {
    server.state.lastSyncId = 9000;
    await started();
    // At cursor 0 a workspace with more than MAX_CATCH_UP actions would re-bootstrap every load.
    expect(FakeSocket.all.map((s) => s.cursor)).toEqual([9000]);
  });
});
