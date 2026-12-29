import { suspendMember, unsuspendMember } from "@clyra/commands";
import { SYNC_SCHEMA_VERSION } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aSyncServer, type Client, type SyncServer, type Workspace } from "./sync-server.ts";

const url = process.env.DATABASE_URL ?? "";

/** Who may hold a live sync socket, and who the workspace sees online. */
describe.skipIf(!url)("Sync: live connections", () => {
  let sync: SyncServer;
  let acme: Workspace;
  let owner: Client;

  beforeAll(async () => {
    sync = await aSyncServer(url);
    acme = await sync.aWorkspace("Acme");
    owner = acme.as(acme.owner);
  });

  afterAll(() => sync.stop());

  describe("refused connections", () => {
    it("refuses a socket from a foreign origin", async () => {
      await expect(owner.connect(0, { origin: "https://evil.test" }).opened).rejects.toThrow("403");
    });

    it("refuses a socket nobody is signed in for", async () => {
      await expect(acme.as("").connect(0).opened).rejects.toThrow("401");
    });

    it("tells an outdated client to reload, with the server's schema version", async () => {
      const old = owner.connect(0, { version: SYNC_SCHEMA_VERSION - 1 });
      await old.opened;
      expect(await old.next((m) => m.t === "reload")).toMatchObject({
        schemaVersion: SYNC_SCHEMA_VERSION,
      });
    });
  });

  describe("suspended members", () => {
    it("closes a member's live socket when they're suspended", async () => {
      const id = await acme.aPerson("Sue");
      const live = await acme.as(id).watch();
      await suspendMember(acme.ownerCtx, acme.id, id);
      expect(await live.closed).toBe(4003);
    });

    it("refuses a suspended member's bootstrap and new sockets", async () => {
      const id = await acme.aPerson("Sid");
      const sid = acme.as(id);
      await suspendMember(acme.ownerCtx, acme.id, id);
      expect((await sid.request(`/sync/bootstrap?workspaceId=${acme.id}`)).status).toBe(404);
      const again = sid.connect(0);
      await again.opened.catch(() => {});
      expect(await again.closed).toBe(4003);
    });

    it("lets an unsuspended member bootstrap again", async () => {
      const id = await acme.aPerson("Sam");
      await suspendMember(acme.ownerCtx, acme.id, id);
      await unsuspendMember(acme.ownerCtx, acme.id, id);
      expect((await acme.as(id).request(`/sync/bootstrap?workspaceId=${acme.id}`)).status).toBe(
        200,
      );
    });
  });

  describe("presence", () => {
    // Each case gets its own workspace, so nobody else's sockets show up in its presence list.
    const usersOnline = (ids: string[]) => [...ids].sort().join();

    it("lists everyone connected to the workspace", async () => {
      const ws = await sync.aWorkspace("Present");
      const guest = await ws.aPerson("Guest", "guest");
      const a = await ws.as(ws.owner).watch();
      await a.next((m) => m.t === "presence" && m.users.includes(ws.owner));
      const b = await ws.as(guest).watch();
      const both = usersOnline([ws.owner, guest]);
      await b.next((m) => m.t === "presence" && m.users.join() === both);
      await a.next((m) => m.t === "presence" && m.users.join() === both);
    });

    it("drops someone from the list when they disconnect", async () => {
      const ws = await sync.aWorkspace("Leaving");
      const guest = await ws.aPerson("Guest", "guest");
      const a = await ws.as(ws.owner).watch();
      const b = await ws.as(guest).watch();
      const both = usersOnline([ws.owner, guest]);
      await a.next((m) => m.t === "presence" && m.users.join() === both);
      // When the guest disconnects, the owner's next presence list has only them
      const before = a.seen.length;
      b.sock.close();
      await a.next((m) => m.t === "presence" && m.users.join() === ws.owner, 3000, before);
    });
  });
});
