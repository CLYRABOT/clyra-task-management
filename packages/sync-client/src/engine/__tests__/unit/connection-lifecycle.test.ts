import { SYNC_SCHEMA_VERSION } from "@clyra/domain";
import { describe, expect, it, vi } from "vitest";
import { FakeSocket, flush, ME, useFakeSyncServer } from "./fake-sync-server.ts";

describe("Sync engine: connection lifecycle", () => {
  const { server, created, started } = useFakeSyncServer();

  describe("connecting", () => {
    it("connects only after the first bootstrap, from the snapshot's cursor", async () => {
      server().state.lastSyncId = 9000;
      await started();
      // At cursor 0 a workspace with more than MAX_CATCH_UP actions would re-bootstrap every load.
      expect(FakeSocket.all.map((s) => s.cursor)).toEqual([9000]);
    });

    it("reconnects after a dropped socket from where it got to", async () => {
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

    it("answers the server's pings", async () => {
      const { sock } = await started();
      sock.push({ t: "ping" });
      await flush();
      expect(sock.sent).toContainEqual({ t: "pong" });
    });

    it("shows who is online", async () => {
      const { engine, sock } = await started();
      sock.push({ t: "presence", users: [ME] });
      await flush();
      expect(engine.getStatus().online).toEqual([ME]);
    });
  });

  describe("telling the app it must act", () => {
    it("reports a session that ended, and doesn't become ready", async () => {
      const onUnauthorized = vi.fn();
      server().state.bootstrapStatus = 401;
      const engine = created({ onUnauthorized });
      await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
      expect(engine.getStatus().ready).toBe(false);
    });

    it("asks for a reload when the server runs a newer schema", async () => {
      const onReloadRequired = vi.fn();
      const { sock } = await started({ onReloadRequired });
      sock.push({ t: "reload", schemaVersion: SYNC_SCHEMA_VERSION + 1 });
      await flush();
      expect(onReloadRequired).toHaveBeenCalledOnce();
    });

    it("asks for a reload when the server closes the socket as outdated", async () => {
      const onReloadRequired = vi.fn();
      const { sock } = await started({ onReloadRequired });
      sock.close(4001);
      expect(onReloadRequired).toHaveBeenCalledOnce();
    });

    it("reports lost access and goes offline when the server closes the socket for it", async () => {
      const onAccessLost = vi.fn();
      const { engine, sock } = await started({ onAccessLost });
      sock.close(4003);
      expect(onAccessLost).toHaveBeenCalledOnce();
      expect(engine.getStatus().connection).toBe("offline");
    });
  });
});
