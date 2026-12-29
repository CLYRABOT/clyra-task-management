/**
 * The outside world of a sync engine, faked: the server's HTTP endpoints (bootstrap, batch,
 * mutate) and its WebSocket. `useFakeSyncServer()` installs both for each test and disposes the
 * engines the test started.
 */
import {
  type BootstrapLine,
  type MutateResult,
  newId,
  type ServerMessage,
  SYNC_SCHEMA_VERSION,
  type SyncAction,
} from "@clyra/domain";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { Row } from "../../../replica/index.ts";
import { createSyncEngine, type SyncEngine, type SyncEngineOptions } from "../../index.ts";

/** A WebSocket the test drives: `open()`, `push(msg)`, and `close(code)` from the server side. */
export class FakeSocket {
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

export const T1 = newId();
export const T2 = newId();
export const ME = newId();
export const anIssue = (id: string, teamId = T1, title = id): Row => ({ id, teamId, title });

type Mutate = (body: {
  transactions: { clientTxId: string; ops: unknown[] }[];
}) => Response | Promise<Response>;

/** The server side of fetch: bootstrap snapshots, batches and mutations, with a request log. */
function fakeServer() {
  const state = {
    lastSyncId: 5,
    rows: [
      { m: "team", d: { id: T1 } },
      { m: "issue", d: anIssue("a") },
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

  /** From now on the server refuses every transaction: an empty title. */
  const refuseEverything = () => {
    state.mutate = (body) =>
      json({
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

  return { state, fetch, json, refuseEverything };
}

export type FakeServer = ReturnType<typeof fakeServer>;

/** A sync action as the server streams it, in team T1 unless `extra` says otherwise. */
export const anAction = (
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
export const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Installs a fresh fake server and socket for each test; `started()` brings an engine online. */
export function useFakeSyncServer() {
  let server: FakeServer;
  const engines: SyncEngine[] = [];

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

  /** An engine that was created; each gets its own workspace (and so its own leader lock). */
  function created(opts: Partial<SyncEngineOptions> = {}) {
    const engine = createSyncEngine({ workspaceId: newId(), ...opts });
    engines.push(engine);
    return engine;
  }

  /** A bootstrapped engine whose socket is open. */
  async function started(opts: Partial<SyncEngineOptions> = {}) {
    const engine = created(opts);
    await vi.waitFor(() => expect(engine.getStatus().ready).toBe(true));
    const sock = FakeSocket.all.at(-1);
    if (!sock) throw new Error("no socket");
    sock.open();
    await flush();
    return { engine, sock };
  }

  return { server: () => server, created, started };
}

/** The ids of the rows the server has confirmed, sorted. */
export const confirmedIds = (engine: SyncEngine, model: "issue" | "team") =>
  [...engine.confirmed(model).keys()].sort();

/** A local change, for transactions that need one (TanStack DB skips empty ones). */
export const renameIssueA = (engine: SyncEngine, title: string) => () =>
  engine.collections.issue.update("a", (d) => {
    d.title = title;
  });
