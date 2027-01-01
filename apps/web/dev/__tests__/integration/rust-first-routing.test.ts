// @vitest-environment node
import { readFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { RUST_ROUTE, rustFirstMiddleware, rustFirstUpgrade } from "../../rust-first.ts";

/** A server on a free port; `handle` answers each request. */
async function listen(handle: Parameters<typeof createServer>[1]): Promise<Server> {
  const server = createServer(handle);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return server;
}
const urlOf = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
});

/** A stand-in Node server for writes the dev server sends on itself. */
async function nodeServer() {
  const node = await listen(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`node ${req.method} ${body}`);
  });
  servers.push(node);
  return urlOf(node);
}

/** The dev server: the Rust-first routing, then "node" for anything passed on. */
async function devServer(rustUrl: string, nodeUrl = "http://127.0.0.1:1") {
  const handle = rustFirstMiddleware(rustUrl, nodeUrl);
  const dev = await listen((req, res) => {
    void handle(req, res, () => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("node");
    });
  });
  servers.push(dev);
  return urlOf(dev);
}

/** A stand-in Rust server that echoes the request it was sent. */
async function rustServer() {
  const rust = await listen(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    const seen = { path: req.url, cookie: req.headers.cookie };
    res.write(
      `${JSON.stringify(req.method === "GET" ? seen : { ...seen, method: req.method, body })}\n`,
    );
    res.end(`${JSON.stringify({ meta: {} })}\n`);
  });
  servers.push(rust);
  return urlOf(rust);
}

describe("Dev routing during the move to Rust", () => {
  it("sends a bootstrap to the Rust server, with its query and the session cookie", async () => {
    const dev = await devServer(await rustServer());
    const res = await fetch(`${dev}/sync/bootstrap?workspaceId=w1`, {
      headers: { cookie: "better-auth.session_token=abc" },
    });
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [first, last] = (await res.text()).trim().split("\n");
    expect(JSON.parse(first ?? "")).toEqual({
      path: "/sync/bootstrap?workspaceId=w1",
      cookie: "better-auth.session_token=abc",
    });
    expect(JSON.parse(last ?? "")).toEqual({ meta: {} });
  });

  it("lets Node answer when the Rust server isn't running", async () => {
    // A port nothing listens on: a server that closed.
    const gone = await listen(() => undefined);
    const url = urlOf(gone);
    await new Promise((done) => gone.close(done));
    const dev = await devServer(url);
    const res = await fetch(`${dev}/sync/batch?workspaceId=w1&model=closed_issues`);
    expect(await res.text()).toBe("node");
  });

  it("leaves routes that haven't moved with Node", async () => {
    const dev = await devServer(await rustServer());
    const documents = await fetch(`${dev}/api/v1/workspaces/w1/documents`);
    expect(await documents.text()).toBe("node");
    expect(await (await fetch(`${dev}/sync/mutate`, { method: "POST" })).text()).toBe("node");
  });

  it("sends a write that moved to Rust with its body", async () => {
    const dev = await devServer(await rustServer());
    const res = await fetch(`${dev}/api/v1/workspaces/w1/teams/t1/members/p1`, {
      method: "PATCH",
      headers: { cookie: "better-auth.session_token=abc", "content-type": "application/json" },
      body: JSON.stringify({ role: "owner" }),
    });
    const [first] = (await res.text()).trim().split("\n");
    expect(JSON.parse(first ?? "")).toEqual({
      path: "/api/v1/workspaces/w1/teams/t1/members/p1",
      cookie: "better-auth.session_token=abc",
      method: "PATCH",
      body: '{"role":"owner"}',
    });
  });

  it("sends a write to Node, body and all, when the Rust server isn't running", async () => {
    const dev = await devServer(await aClosedPort(), await nodeServer());
    const res = await fetch(`${dev}/api/v1/workspaces/w1/teams`, {
      method: "POST",
      body: JSON.stringify({ name: "Ops" }),
    });
    expect(await res.text()).toBe('node POST {"name":"Ops"}');
  });

  it("keeps inviting with Node, since Rust can't send the emails yet", async () => {
    const dev = await devServer(await rustServer());
    const invite = await fetch(`${dev}/api/v1/workspaces/w1/invitations`, { method: "POST" });
    const list = await fetch(`${dev}/api/v1/workspaces/w1/invitations`);
    expect(await invite.text()).toBe("node");
    expect(await list.text()).not.toBe("node");
  });

  it("matches the same paths as the production proxy", () => {
    const caddyfile = readFileSync(
      new URL("../../../../../deploy/docker/Caddyfile", import.meta.url),
      "utf8",
    );
    expect(caddyfile).toContain(`@rust path_regexp rust ${RUST_ROUTE}\n`);
  });
});

/** A stand-in server that accepts WebSocket upgrades and says who it is. */
async function upgradingServer(name: string) {
  const server = await listen((_req, res) => res.end());
  server.on("upgrade", (req, socket) => {
    socket.end(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `X-Served-By: ${name}\r\nX-Path: ${req.url}\r\nX-Cookie: ${req.headers.cookie}\r\n\r\n`,
    );
  });
  servers.push(server);
  return urlOf(server);
}

/** The dev server taking upgrades with the Rust-first routing; anything else is refused. */
async function devUpgrades(rustUrl: string, nodeUrl: string) {
  const upgrade = rustFirstUpgrade(rustUrl, nodeUrl);
  const dev = await listen((_req, res) => res.end());
  dev.on("upgrade", (req, socket, head) => {
    if (!upgrade(req, socket, head)) socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
  });
  servers.push(dev);
  return urlOf(dev);
}

/** Opens a WebSocket upgrade and returns the headers of the server that answered it. */
function upgradeAt(url: string): Promise<Record<string, string | string[] | undefined>> {
  return new Promise((done, fail) => {
    const req = request(url, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        cookie: "better-auth.session_token=abc",
      },
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      done(res.headers);
    });
    req.on("response", (res) => fail(new Error(`no upgrade: ${res.statusCode}`)));
    req.on("error", fail);
    req.end();
  });
}

async function aClosedPort() {
  const gone = await listen(() => undefined);
  const url = urlOf(gone);
  await new Promise((done) => gone.close(done));
  return url;
}

describe("Dev routing of the live socket during the move to Rust", () => {
  it("hands the live socket to the Rust server, with its query and the session cookie", async () => {
    const dev = await devUpgrades(await upgradingServer("rust"), await upgradingServer("node"));
    const headers = await upgradeAt(`${dev}/sync/ws?workspaceId=w1&cursor=4`);
    expect(headers["x-served-by"]).toBe("rust");
    expect(headers["x-path"]).toBe("/sync/ws?workspaceId=w1&cursor=4");
    expect(headers["x-cookie"]).toBe("better-auth.session_token=abc");
  });

  it("hands it to Node when the Rust server isn't running", async () => {
    const dev = await devUpgrades(await aClosedPort(), await upgradingServer("node"));
    expect((await upgradeAt(`${dev}/sync/ws?workspaceId=w1`))["x-served-by"]).toBe("node");
  });

  it("leaves other sockets alone", async () => {
    const dev = await devUpgrades(await upgradingServer("rust"), await upgradingServer("node"));
    await expect(upgradeAt(`${dev}/collab`)).rejects.toThrow("404");
  });
});
