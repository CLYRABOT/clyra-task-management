import { createTeam } from "@clyra/commands";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aWorkspace,
  configured,
  connect,
  done,
  isDelta,
  isPresence,
  isReload,
  revoke,
  type Socket,
  SYNC_SCHEMA_VERSION,
  signIn,
  type Workspace,
} from "../harness.ts";

describe.skipIf(!configured)("Live sync over WebSocket", () => {
  let acme: Workspace;
  let memberId = "";
  let member = "";
  let outsider = "";
  let eng = "";
  let secret = "";
  const sockets: Socket[] = [];
  const open = async (opts: Partial<Parameters<typeof connect>[0]> = {}) => {
    const s = await connect({ workspaceId: acme.workspaceId, cookie: member, ...opts });
    sockets.push(s);
    return s;
  };

  beforeAll(async () => {
    acme = await aWorkspace("Acme");
    const m = await acme.aPerson("Mia Member", "member");
    memberId = m.id;
    const o = await acme.anOutsider("Olga Outsider");
    const engTeam = await acme.aTeam("Engineering", "ENG");
    const secretTeam = await createTeam(acme.owner.as, acme.workspaceId, {
      name: "Secret",
      key: "SEC",
      private: true,
    });
    if (!engTeam || !secretTeam) throw new Error("teams were not created");
    [eng, secret] = [engTeam.id, secretTeam.id];
    member = (await signIn(m.id)).cookie;
    outsider = (await signIn(o.id)).cookie;
  });

  afterAll(async () => {
    for (const s of sockets) s.close();
    await done();
  });

  describe("who may connect", () => {
    it("refuses a socket opened from another site", async () => {
      const s = await open({ origin: "https://evil.example" });
      expect(s).toMatchObject({ open: false, status: 403 });
    });

    it("refuses a socket without a session", async () => {
      const s = await open({ cookie: undefined });
      expect(s).toMatchObject({ open: false, status: 401 });
    });

    it("refuses a workspace id that isn't an id, or a cursor below zero", async () => {
      expect(await open({ workspaceId: "acme" })).toMatchObject({ open: false, status: 400 });
      expect(await open({ cursor: -1 })).toMatchObject({ open: false, status: 400 });
    });

    it("tells a client built for another schema to reload, then closes", async () => {
      const s = await open({ schemaVersion: SYNC_SCHEMA_VERSION - 1 });
      expect(s.open).toBe(true);
      expect(await s.next(isReload)).toEqual({ t: "reload", schemaVersion: SYNC_SCHEMA_VERSION });
      expect((await s.closed).code).toBe(4001);
    });

    it("closes the socket of someone outside the workspace as not a member", async () => {
      const s = await open({ cookie: outsider });
      expect(s.open).toBe(true);
      expect((await s.closed).code).toBe(4003);
    });
  });

  describe("what a member receives", () => {
    it("says who is here once connected, themselves included", async () => {
      const s = await open({ cursor: await acme.syncHead() });
      const presence = await s.next(
        (m): m is Extract<typeof m, { t: "presence" }> =>
          isPresence(m) && m.users.includes(memberId),
      );
      expect(presence.users).toContain(memberId);
    });

    it("sends the actions written after its cursor, in order, with a cursor past them all", async () => {
      const s = await open({ cursor: await acme.syncHead() });
      const issue = await acme.anIssue(eng, { title: "Arrives live" });
      const delta = await s.next(
        (m): m is Extract<typeof m, { t: "delta" }> =>
          isDelta(m) && m.actions.some((a) => a.modelId === issue.id),
      );
      const action = delta.actions.find((a) => a.modelId === issue.id);
      expect(action).toMatchObject({
        model: "issue",
        action: "I",
        groups: [`team:${eng}`],
        data: expect.objectContaining({ id: issue.id, title: "Arrives live", teamId: eng }),
        clientTxId: null,
      });
      const ids = delta.actions.map((a) => a.syncId);
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
      // The cursor is the workspace's head, which may be past actions this member doesn't get.
      expect(delta.lastSyncId).toBeGreaterThanOrEqual(ids.at(-1) ?? 0);
    });

    it("catches up from an older cursor with what it missed", async () => {
      const before = await acme.syncHead();
      const missed = await acme.anIssue(eng, { title: "Missed while away" });
      const s = await open({ cursor: before });
      await s.next(
        (m): m is Extract<typeof m, { t: "delta" }> =>
          isDelta(m) && m.actions.some((a) => a.modelId === missed.id),
      );
    });

    it("never sends the actions of a private team the member isn't on", async () => {
      const s = await open({ cursor: await acme.syncHead() });
      const hidden = await acme.anIssue(secret, { title: "Classified" });
      const visible = await acme.anIssue(eng, { title: "After the secret" });
      await s.next(
        (m): m is Extract<typeof m, { t: "delta" }> =>
          isDelta(m) && m.actions.some((a) => a.modelId === visible.id),
      );
      const sent = s.seen.flatMap((m) => (m.t === "delta" ? m.actions : []));
      expect(sent.map((a) => a.modelId)).not.toContain(hidden.id);
    });

    it("closes the socket of a session that was signed out elsewhere", async () => {
      const session = await signIn(memberId);
      const s = await open({ cookie: session.cookie, cursor: await acme.syncHead() });
      expect(s.open).toBe(true);
      await s.next(isPresence);
      await revoke(session.id);
      expect((await s.closed).code).toBe(4401);
    });
  });
});
