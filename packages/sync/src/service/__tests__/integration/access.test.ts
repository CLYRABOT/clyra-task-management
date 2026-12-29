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
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createSyncService } from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };

type Meta = Extract<BootstrapLine, { meta: unknown }>;
type Row = Extract<BootstrapLine, { m: string }>;

/**
 * Access control across the sync surface: what bootstrap, batches, mutations and live deltas
 * reveal to members of private teams, guests, outsiders and other workspaces.
 */
describe.skipIf(!url)("sync access control", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let base = "";
  let server: Server;
  let service: ReturnType<typeof createSyncService>;
  let owner = "";
  let member = "";
  let guest = "";
  let outsider = "";
  let ws = "";
  let pub = "";
  let secret = "";
  let secretIssue = "";
  let otherOwner = "";
  let otherWs = "";
  let otherTeam = "";
  let otherIssue = "";

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }

  const join = (workspaceId: string, principalId: string, role: "member" | "guest") =>
    db.insert(schema.member).values({ id: newId(), workspaceId, principalId, role });

  const http = (who: string, path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      ...init,
      headers: { "x-test-user": who, "content-type": "application/json" },
    });

  async function boot(who: string, teams?: string[]) {
    const q = teams ? `&teams=${teams.join(",")}` : "";
    const res = await http(who, `/sync/bootstrap?workspaceId=${ws}${q}`);
    expect(res.status).toBe(200);
    const lines = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as BootstrapLine);
    return {
      rows: lines.filter((l): l is Row => "m" in l),
      meta: lines.at(-1) as Meta,
    };
  }

  const ids = (rows: Row[], model: string) =>
    rows.filter((r) => r.m === model).map((r) => (r.d as { id: string }).id);

  async function mutateIn(who: string, workspaceId: string, ops: unknown[], clientTxId = newId()) {
    const res = await http(who, "/sync/mutate", {
      method: "POST",
      body: JSON.stringify({ workspaceId, transactions: [{ clientTxId, ops }] }),
    });
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: MutateResult[] };
    return results[0] as MutateResult;
  }
  const mutate = (who: string, ops: unknown[], clientTxId?: string) =>
    mutateIn(who, ws, ops, clientTxId);

  const issueOp = (teamId: string, title: string, id = newId()) => ({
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

  const batch = async (who: string, query: string) => {
    const res = await http(who, `/sync/batch?workspaceId=${ws}&${query}`);
    return {
      status: res.status,
      lines: res.ok ? ((await res.json()) as { lines: Row[] }).lines : [],
    };
  };

  /** Opens a socket at the current head and collects every message it receives. */
  async function watch(who: string) {
    const { meta } = await boot(who);
    const sock = new WebSocket(
      `${base.replace("http", "ws")}/sync/ws?workspaceId=${ws}&cursor=${meta.meta.lastSyncId}&schemaVersion=${SYNC_SCHEMA_VERSION}`,
      { headers: { "x-test-user": who, origin: "http://app.test" } },
    );
    const seen: ServerMessage[] = [];
    sock.on("message", (raw) => seen.push(JSON.parse(String(raw)) as ServerMessage));
    await new Promise<void>((res, rej) => {
      sock.on("open", () => res());
      sock.on("error", rej);
    });
    const actions = () => seen.flatMap((m) => (m.t === "delta" ? m.actions : []));
    const until = async (pred: () => boolean, ms = 3000) => {
      const end = Date.now() + ms;
      while (!pred()) {
        if (Date.now() > end) throw new Error("timed out waiting for message");
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { sock, actions, until };
  }

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    outsider = await makeUser("outsider");
    otherOwner = await makeUser("other");
    const ctx = { db, principalId: owner };
    ws =
      (await createWorkspace(ctx, { name: "Access", urlKey: `acc-${tag}`, logoUrl: null }))?.id ??
      "";
    pub = (await createTeam(ctx, ws, { name: "Public", key: "PUB" })).id;
    secret = (await createTeam(ctx, ws, { name: "Secret", key: "SEC", private: true })).id;
    await join(ws, member, "member");
    await join(ws, guest, "guest");

    const otherCtx = { db, principalId: otherOwner };
    otherWs =
      (
        await createWorkspace(otherCtx, {
          name: "Other",
          urlKey: `acc-other-${tag}`,
          logoUrl: null,
        })
      )?.id ?? "";
    otherTeam = (await createTeam(otherCtx, otherWs, { name: "Theirs", key: "OTH" })).id;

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

    secretIssue = newId();
    expect((await mutate(owner, [issueOp(secret, "Classified", secretIssue)])).ok).toBe(true);
    otherIssue = newId();
    expect(
      (await mutateIn(otherOwner, otherWs, [issueOp(otherTeam, "Theirs", otherIssue)])).ok,
    ).toBe(true);
  });

  afterAll(async () => {
    await service.hub.stop();
    server.close();
    await pool.end();
  });

  describe("bootstrap", () => {
    it("hides a private team and its issues from members who aren't on it", async () => {
      const own = await boot(owner);
      expect(ids(own.rows, "team")).toEqual(expect.arrayContaining([pub, secret]));
      expect(ids(own.rows, "issue")).toContain(secretIssue);

      const { rows, meta } = await boot(member);
      expect(ids(rows, "team")).toContain(pub);
      expect(ids(rows, "team")).not.toContain(secret);
      expect(ids(rows, "issue")).not.toContain(secretIssue);
      expect(meta.meta.groups).not.toContain(`team:${secret}`);
      expect(rows.some((r) => (r.d as { teamId?: string }).teamId === secret)).toBe(false);
    });

    it("ignores teams the actor can't see in a partial bootstrap", async () => {
      const { rows } = await boot(member, [secret]);
      expect(rows).toEqual([]);
    });

    it("gives guests only their own teams and no initiatives", async () => {
      const { rows, meta } = await boot(guest);
      expect(ids(rows, "team")).toEqual([]);
      expect(rows.some((r) => r.m === "initiative")).toBe(false);
      expect(meta.meta.groups).not.toContain(`wsm:${ws}`);
    });

    it("never sends email addresses with member rows", async () => {
      const { rows } = await boot(member);
      const users = rows.filter((r) => r.m === "user");
      expect(users.length).toBeGreaterThanOrEqual(3);
      for (const u of users) expect(u.d).not.toHaveProperty("email");
      expect(JSON.stringify(rows)).not.toContain("@example.com");
    });

    it("refuses outsiders and malformed workspace ids", async () => {
      expect((await http(outsider, `/sync/bootstrap?workspaceId=${ws}`)).status).toBe(404);
      expect((await http(owner, `/sync/bootstrap?workspaceId=${otherWs}`)).status).toBe(404);
      expect((await http(owner, "/sync/bootstrap?workspaceId=nope")).status).toBeGreaterThanOrEqual(
        400,
      );
      expect((await http("", `/sync/bootstrap?workspaceId=${ws}`)).status).toBe(401);
    });
  });

  describe("batch", () => {
    it("returns nothing for history or closed issues of a team the actor can't see", async () => {
      expect((await batch(owner, `model=issue_history&issueId=${secretIssue}`)).lines).not.toEqual(
        [],
      );
      expect((await batch(member, `model=issue_history&issueId=${secretIssue}`)).lines).toEqual([]);
      expect((await batch(member, `model=closed_issues&teamId=${secret}`)).lines).toEqual([]);
      expect((await batch(owner, `model=closed_issues&teamId=${otherTeam}`)).lines).toEqual([]);
      expect((await batch(owner, `model=issue_history&issueId=${otherIssue}`)).lines).toEqual([]);
    });

    it("returns nothing for unknown models and refuses outsiders", async () => {
      expect(await batch(owner, "model=user")).toEqual({ status: 200, lines: [] });
      expect((await batch(outsider, `model=closed_issues&teamId=${pub}`)).status).toBe(404);
    });
  });

  describe("mutate", () => {
    it("rejects malformed requests before any command runs", async () => {
      const post = (body: unknown) =>
        http(owner, "/sync/mutate", { method: "POST", body: JSON.stringify(body) });
      const tx = (ops: unknown[]) => ({
        workspaceId: ws,
        transactions: [{ clientTxId: newId(), ops }],
      });
      expect((await post(tx([]))).status).toBe(400);
      expect((await post(tx([{ op: "drop", model: "issue" }]))).status).toBe(400);
      expect((await post(tx([{ op: "update", model: "issue", id: "1 OR 1=1" }]))).status).toBe(400);
      expect((await post({ workspaceId: ws, transactions: [] })).status).toBe(400);
      const tooMany = Array.from({ length: 101 }, () => issueOp(pub, "x"));
      expect((await post(tx(tooMany))).status).toBe(400);
      const res = await http(owner, "/sync/mutate", { method: "POST", body: "{not json" });
      expect(res.status).toBe(400);
    });

    it("refuses whitelisted ops on models that have no command", async () => {
      const result = await mutate(owner, [{ op: "delete", model: "workspace", id: ws }]);
      expect(result).toMatchObject({ ok: false, code: "validation" });
    });

    it("refuses outsiders, and members of one workspace acting on another", async () => {
      expect(await mutate(outsider, [issueOp(pub, "nope")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await mutateIn(owner, otherWs, [issueOp(otherTeam, "nope")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
      // Ids from the other workspace, sent with a workspace the actor does belong to.
      expect((await mutate(owner, [issueOp(otherTeam, "cross")])).ok).toBe(false);
      expect(
        (
          await mutate(owner, [
            { op: "update", model: "issue", id: otherIssue, data: { title: "x" } },
          ])
        ).ok,
      ).toBe(false);
      expect((await mutate(owner, [{ op: "delete", model: "issue", id: otherIssue }])).ok).toBe(
        false,
      );
      const [still] = await db
        .select({ title: schema.issue.title, deletedAt: schema.issue.deletedAt })
        .from(schema.issue)
        .where(eq(schema.issue.id, otherIssue));
      expect(still).toEqual({ title: "Theirs", deletedAt: null });
    });

    it("keeps members off private teams they don't belong to, without revealing them", async () => {
      expect(await mutate(member, [issueOp(secret, "sneak")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
      const edit = await mutate(member, [
        { op: "update", model: "issue", id: secretIssue, data: { title: "pwned" } },
      ]);
      expect(edit).toMatchObject({ ok: false, code: "not_found" });
    });

    it("rolls back a whole transaction when one op fails", async () => {
      const id = newId();
      const result = await mutate(member, [issueOp(pub, "first", id), issueOp(secret, "second")]);
      expect(result.ok).toBe(false);
      const { rows } = await boot(owner);
      expect(ids(rows, "issue")).not.toContain(id);
    });

    it("doesn't let one principal replay or read another's transaction id", async () => {
      const clientTxId = newId();
      const first = await mutate(owner, [issueOp(pub, "mine")], clientTxId);
      expect(first.ok).toBe(true);
      const replay = await mutate(member, [issueOp(pub, "theirs")], clientTxId);
      expect(replay).toMatchObject({ ok: false, code: "conflict" });
      const { rows } = await boot(owner);
      const titles = rows
        .filter((r) => r.m === "issue")
        .map((r) => (r.d as { title: string }).title);
      expect(titles).not.toContain("theirs");
    });

    it("stores failed transactions as not done, so a fixed retry can still apply", async () => {
      const clientTxId = newId();
      const id = newId();
      expect((await mutate(owner, [issueOp(pub, "", id)], clientTxId)).ok).toBe(false);
      expect((await mutate(owner, [issueOp(pub, "fixed", id)], clientTxId)).ok).toBe(true);
    });

    it("keeps reminders personal: set, moved and cancelled only by their owner", async () => {
      const issueId = newId();
      expect((await mutate(member, [issueOp(pub, "remind me", issueId)])).ok).toBe(true);
      const id = newId();
      const remindAt = new Date(Date.now() + 3_600_000).toISOString();
      const target = { kind: "issue", issueId };
      const set = await mutate(member, [
        { op: "create", model: "reminder", data: { id, target, remindAt } },
      ]);
      expect(set.ok).toBe(true);
      // Only the owner's bootstrap has it.
      expect(ids((await boot(member)).rows, "reminder")).toEqual([id]);
      expect(ids((await boot(owner)).rows, "reminder")).not.toContain(id);
      // Nobody else can move or cancel it, and nobody can remind about a hidden issue.
      const later = new Date(Date.now() + 7_200_000).toISOString();
      expect(
        await mutate(owner, [{ op: "update", model: "reminder", id, data: { remindAt: later } }]),
      ).toMatchObject({ ok: false, code: "not_found" });
      expect(
        await mutate(member, [
          {
            op: "create",
            model: "reminder",
            data: { id: newId(), target: { kind: "issue", issueId: secretIssue }, remindAt },
          },
        ]),
      ).toMatchObject({ ok: false, code: "not_found" });
      expect((await mutate(owner, [{ op: "delete", model: "reminder", id }])).ok).toBe(true);
      expect(ids((await boot(member)).rows, "reminder")).toEqual([id]);
      expect((await mutate(member, [{ op: "delete", model: "reminder", id }])).ok).toBe(true);
      expect(ids((await boot(member)).rows, "reminder")).toEqual([]);
    });
  });

  describe("live deltas", () => {
    it("doesn't push private team issues to members outside the team", async () => {
      const o = await watch(owner);
      const m = await watch(member);
      const hidden = newId();
      const visible = newId();
      expect((await mutate(owner, [issueOp(secret, "hidden", hidden)])).ok).toBe(true);
      expect((await mutate(owner, [issueOp(pub, "visible", visible)])).ok).toBe(true);
      await o.until(() => o.actions().some((a) => a.modelId === visible));
      await m.until(() => m.actions().some((a) => a.modelId === visible));
      expect(o.actions().some((a) => a.modelId === hidden)).toBe(true);
      expect(m.actions().some((a) => a.modelId === hidden)).toBe(false);
      o.sock.close();
      m.sock.close();
    });

    // Guests join `ws:` too, so team rows must not go there: bootstrap withholds public teams.
    it("doesn't push rows of teams a guest can't see", async () => {
      const o = await watch(owner);
      const g = await watch(guest);
      expect(
        (
          await mutate(owner, [
            { op: "update", model: "team", id: pub, data: { description: "x" } },
          ])
        ).ok,
      ).toBe(true);
      // A workspace-wide change after it, so the guest has caught up when it arrives.
      const label = newId();
      expect(
        (
          await mutate(owner, [
            {
              op: "create",
              model: "label",
              data: { id: label, teamId: null, name: `L${tag}`, color: "#ff0000" },
            },
          ])
        ).ok,
      ).toBe(true);
      await o.until(() => o.actions().some((a) => a.modelId === label));
      await g.until(() => g.actions().some((a) => a.modelId === label));
      expect(o.actions().some((a) => a.model === "team" && a.modelId === pub)).toBe(true);
      const leaked = g.actions().filter((a) => a.model === "team");
      o.sock.close();
      g.sock.close();
      expect(leaked).toEqual([]);
    });
  });
});
