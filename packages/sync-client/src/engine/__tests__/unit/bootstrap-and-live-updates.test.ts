import { describe, expect, it, vi } from "vitest";
import {
  anAction,
  anIssue,
  confirmedIds,
  flush,
  T1,
  T2,
  useFakeSyncServer,
} from "./fake-sync-server.ts";

describe("Sync engine: bootstrap and live updates", () => {
  const { server, started } = useFakeSyncServer();

  describe("bootstrap", () => {
    it("loads the server's snapshot into its collections", async () => {
      const { engine } = await started();
      expect(confirmedIds(engine, "issue")).toEqual(["a"]);
      expect(engine.collections.issue.get("a")).toMatchObject({ title: "a" });
    });

    it("becomes the tab leader and goes online once connected", async () => {
      const { engine } = await started();
      expect(engine.getStatus()).toMatchObject({
        ready: true,
        isLeader: true,
        connection: "online",
      });
    });

    it("loads a fresh snapshot when the server asks it to", async () => {
      const { engine, sock } = await started();
      // Given the server's data moved on far enough that it can't stream the gap
      server().state.rows = [
        { m: "team", d: { id: T1 } },
        { m: "issue", d: anIssue("z") },
      ];
      server().state.lastSyncId = 20;
      // When it asks for a re-bootstrap
      sock.push({ t: "rebootstrap", reason: "too_far_behind" });
      await flush();
      // Then the engine holds the new snapshot only
      expect(confirmedIds(engine, "issue")).toEqual(["z"]);
    });
  });

  describe("live deltas", () => {
    it("applies inserted and updated rows from the stream", async () => {
      const { engine, sock } = await started();
      sock.push({
        t: "delta",
        lastSyncId: 7,
        actions: [
          anAction(6, "issue", "I", anIssue("b")),
          anAction(7, "issue", "U", { id: "a", title: "renamed" }),
        ],
      });
      await flush();
      expect(confirmedIds(engine, "issue")).toEqual(["a", "b"]);
      // An update changes only the fields it carries
      expect(engine.confirmed("issue").get("a")).toMatchObject({ title: "renamed", teamId: T1 });
    });

    it("skips actions the snapshot already covers", async () => {
      // Given a snapshot at sync id 5
      const { engine, sock } = await started();
      // When an action from before it arrives
      sock.push({
        t: "delta",
        lastSyncId: 6,
        actions: [anAction(4, "issue", "I", anIssue("old"))],
      });
      await flush();
      expect(confirmedIds(engine, "issue")).toEqual(["a"]);
    });
  });

  describe("team access", () => {
    it("drops a team and its rows when access to it is removed", async () => {
      server().state.rows.push({ m: "team", d: { id: T2 } }, { m: "issue", d: anIssue("c", T2) });
      const { engine, sock } = await started();
      expect(confirmedIds(engine, "issue")).toEqual(["a", "c"]);

      sock.push({ t: "groups", added: [], removed: [`team:${T2}`], syncId: 5 });
      await flush();
      expect(confirmedIds(engine, "issue")).toEqual(["a"]);
      expect(confirmedIds(engine, "team")).toEqual([T1]);
    });

    it("fetches a team's rows when access is added, without applying them twice", async () => {
      // Given an engine without team T2, whose rows the server has at sync id 9
      const { engine, sock } = await started();
      server().state.rows.push({ m: "team", d: { id: T2 } }, { m: "issue", d: anIssue("c", T2) });
      server().state.lastSyncId = 9;
      // When access to T2 is added, and while its snapshot loads a delta it already covers arrives
      sock.push({ t: "groups", added: [`team:${T2}`], removed: [], syncId: 5 });
      sock.push({
        t: "delta",
        lastSyncId: 8,
        actions: [anAction(8, "issue", "D", null, { modelId: "c", groups: [`team:${T2}`] })],
      });
      // Then the team's snapshot is fetched, and the stale delete isn't applied on top of it
      await vi.waitFor(() =>
        expect(server().state.requests.some((r) => r.includes(`teams=${T2}`))).toBe(true),
      );
      await flush();
      expect(confirmedIds(engine, "issue")).toEqual(["a", "c"]);
    });
  });
});
