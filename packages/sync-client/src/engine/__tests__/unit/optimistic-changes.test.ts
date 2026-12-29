import { newId } from "@clyra/domain";
import { describe, expect, it, vi } from "vitest";
import { SyncRejectedError } from "../../index.ts";
import {
  anAction,
  anIssue,
  flush,
  renameIssueA,
  T1,
  useFakeSyncServer,
} from "./fake-sync-server.ts";

describe("Sync engine: optimistic changes", () => {
  const { server, started } = useFakeSyncServer();

  /** Creates an issue locally and sends it to the server. */
  const createIssue = (engine: Awaited<ReturnType<typeof started>>["engine"], id = newId()) =>
    engine.mutate([{ op: "create", model: "issue", data: { id, teamId: T1, title: "new" } }], () =>
      engine.collections.issue.insert(anIssue(id, T1, "new")),
    );

  it("shows a change at once, as pending", async () => {
    const { engine } = await started();
    const id = newId();
    void createIssue(engine, id).catch(() => {});
    expect(engine.collections.issue.get(id)).toMatchObject({ title: "new" });
    expect(engine.getStatus().pending).toBe(1);
  });

  it("settles a change only when its transaction comes back on the stream", async () => {
    const { engine, sock } = await started();
    let settled = false;
    const id = newId();
    const done = createIssue(engine, id).then(() => {
      settled = true;
    });
    // When the server has accepted it, it isn't settled yet
    await vi.waitFor(() => expect(server().state.mutations).toHaveLength(1));
    await flush();
    expect(settled).toBe(false);
    // Then the delta carrying its client transaction id settles it, and the row stays
    const tx = server().state.mutations[0];
    sock.push({
      t: "delta",
      lastSyncId: 6,
      actions: [anAction(6, "issue", "I", anIssue(id, T1, "new"), { clientTxId: tx?.clientTxId })],
    });
    await done;
    expect(engine.getStatus().pending).toBe(0);
    expect(engine.collections.issue.get(id)).toMatchObject({ title: "new" });
  });

  it("rolls back a change the server refuses", async () => {
    const { engine } = await started();
    server().refuseEverything();
    const id = newId();
    await createIssue(engine, id).catch(() => {});
    expect(engine.collections.issue.get(id)).toBeUndefined();
    expect(engine.getStatus().pending).toBe(0);
  });

  it("rejects a refused change with the server's error code and field", async () => {
    const { engine } = await started();
    server().refuseEverything();
    const run = createIssue(engine);
    await expect(run).rejects.toBeInstanceOf(SyncRejectedError);
    await expect(run).rejects.toMatchObject({ code: "validation", field: "title" });
  });

  // tx.when("settled") rejects on failure; onReject (the app's toast) must still fire.
  it("tells the app once when the server refuses a change", async () => {
    const onReject = vi.fn();
    const { engine } = await started({ onReject });
    server().refuseEverything();
    await createIssue(engine).catch(() => {});
    expect(onReject).toHaveBeenCalledOnce();
  });

  // TanStack DB never calls mutationFn for a transaction without local changes.
  it("sends ops that change nothing locally", async () => {
    const { engine, sock } = await started();
    const run = engine.mutate([{ op: "restore", model: "document", id: newId() }], () => {});
    await vi.waitFor(() => expect(server().state.mutations).toHaveLength(1), { timeout: 500 });
    sock.push({ t: "delta", lastSyncId: 6, actions: [] });
    await run;
  });

  it("treats a 400 without results as a refusal, not something to retry", async () => {
    const { engine } = await started();
    server().state.mutate = () =>
      server().json({ error: { code: "validation", message: "Malformed mutation request" } }, 400);
    const run = engine.mutate(
      [{ op: "update", model: "issue", id: "a", data: {} }],
      renameIssueA(engine, "x"),
    );
    await expect(run).rejects.toMatchObject({ message: "Malformed mutation request" });
    expect(server().state.mutations).toHaveLength(1);
  });

  it("retries a failed request with the same client transaction ids, in order", async () => {
    const { engine, sock } = await started();
    // Given a server that is unavailable once
    let calls = 0;
    server().state.mutate = (body) => {
      calls++;
      if (calls === 1) return new Response("", { status: 503 });
      return server().json({
        results: body.transactions.map((t, i) => ({
          clientTxId: t.clientTxId,
          ok: true,
          syncId: 6 + i,
        })),
      });
    };
    // When two changes are made
    const update = { op: "update", model: "issue", id: "a", data: {} } as const;
    const first = engine.mutate([update], renameIssueA(engine, "1"));
    const second = engine.mutate([update], renameIssueA(engine, "2"));
    await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3000 });
    // Then attempt 1 carried both (or the first); the retry resends the same ids, in order
    const ids = server().state.mutations.map((m) => m.clientTxId);
    expect(new Set(ids).size).toBe(2);
    expect(ids.slice(-2)).toEqual([...new Set(ids)]);
    sock.push({ t: "delta", lastSyncId: 7, actions: [] });
    await Promise.all([first, second]);
  });
});
