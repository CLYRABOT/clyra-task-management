import { newId } from "@clyra/domain";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  anAction,
  anIssue,
  confirmedIds,
  FakeSocket,
  flush,
  ME,
  T1,
  useFakeSyncServer,
} from "./fake-sync-server.ts";

const bootstraps = (requests: string[]) => requests.filter((r) => r.includes("/sync/bootstrap"));

/** The socket an engine created after `before` sockets existed, once it has one. */
async function newSocket(before: number) {
  await vi.waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(before));
  return FakeSocket.all.at(-1) as FakeSocket;
}

describe("Sync engine: a returning visit starts from the local database", () => {
  const { server, created, started } = useFakeSyncServer();
  let indexedDB: IDBFactory;
  let workspaceId: string;
  beforeEach(() => {
    indexedDB = new IDBFactory();
    workspaceId = newId();
  });
  const visit = () => ({ workspaceId, userId: ME, indexedDB });

  /** A first visit that bootstraps, receives `deltas`, stores everything and closes the tab. */
  async function firstVisit(deltas: Parameters<FakeSocket["push"]>[0][] = []) {
    const { engine, sock } = await started(visit());
    for (const d of deltas) sock.push(d);
    await flush();
    await engine.localSaved();
    engine.dispose();
  }

  it("renders from stored rows without downloading the workspace again", async () => {
    await firstVisit();
    server().state.requests = [];
    // When the user comes back
    const engine = created(visit());
    await vi.waitFor(() => expect(engine.getStatus().ready).toBe(true));
    // Then the rows are there and no snapshot was fetched
    expect(confirmedIds(engine, "issue")).toEqual(["a"]);
    expect(bootstraps(server().state.requests)).toEqual([]);
  });

  it("catches up over the socket from where the last visit stopped", async () => {
    // Given a first visit that saw changes up to sync id 7
    await firstVisit([
      { t: "delta", lastSyncId: 7, actions: [anAction(7, "issue", "I", anIssue("b"))] },
    ]);
    // When the user comes back
    const before = FakeSocket.all.length;
    const engine = created(visit());
    const sock = await newSocket(before);
    expect(sock.cursor).toBe(7);
    sock.open();
    // Then what happened meanwhile streams in on top of the stored rows
    sock.push({
      t: "delta",
      lastSyncId: 8,
      actions: [anAction(8, "issue", "U", { id: "a", title: "renamed while away" })],
    });
    await flush();
    expect(confirmedIds(engine, "issue")).toEqual(["a", "b"]);
    expect(engine.confirmed("issue").get("a")).toMatchObject({ title: "renamed while away" });
  });

  it("stores deletions, so a removed issue doesn't come back on the next visit", async () => {
    await firstVisit([
      { t: "delta", lastSyncId: 6, actions: [anAction(6, "issue", "D", { id: "a" })] },
    ]);
    const engine = created(visit());
    await vi.waitFor(() => expect(engine.getStatus().ready).toBe(true));
    expect(confirmedIds(engine, "issue")).toEqual([]);
  });

  it("replaces the stored rows when the server asks for a fresh snapshot", async () => {
    // Given stored rows the server can no longer stream a gap for
    await firstVisit();
    server().state.rows = [
      { m: "team", d: { id: T1 } },
      { m: "issue", d: anIssue("z") },
    ];
    server().state.lastSyncId = 50;
    const before = FakeSocket.all.length;
    const engine = created(visit());
    const sock = await newSocket(before);
    expect(sock.cursor).toBe(5);
    sock.open();
    // When it answers the connection with a re-bootstrap
    sock.push({ t: "rebootstrap", reason: "cursor_too_old" });
    await flush();
    await engine.localSaved();
    engine.dispose();
    // Then the next visit starts from the new snapshot
    const next = created(visit());
    await vi.waitFor(() => expect(next.getStatus().ready).toBe(true));
    expect(confirmedIds(next, "issue")).toEqual(["z"]);
  });

  it("doesn't store a change the server hasn't confirmed", async () => {
    const { engine } = await started(visit());
    // Given the server never answers the mutation
    server().state.mutate = () => new Promise<Response>(() => {});
    void engine
      .mutate([], () =>
        engine.collections.issue.update("a", (d) => {
          d.title = "typed offline";
        }),
      )
      .catch(() => {});
    await flush();
    await engine.localSaved();
    engine.dispose();
    const next = created(visit());
    await vi.waitFor(() => expect(next.getStatus().ready).toBe(true));
    expect(next.confirmed("issue").get("a")).toMatchObject({ title: "a" });
  });

  it("downloads the workspace when nothing is stored yet", async () => {
    const { engine } = await started(visit());
    expect(confirmedIds(engine, "issue")).toEqual(["a"]);
    expect(bootstraps(server().state.requests)).toHaveLength(1);
  });

  it("keeps nothing in the browser without a signed-in user id", async () => {
    const { engine } = await started({ workspaceId, indexedDB });
    await engine.localSaved();
    engine.dispose();
    server().state.requests = [];
    const next = created({ workspaceId, indexedDB });
    await vi.waitFor(() => expect(next.getStatus().ready).toBe(true));
    expect(bootstraps(server().state.requests)).toHaveLength(1);
  });
});
