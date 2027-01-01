// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { rustFirstMiddleware } from "../../rust-first.ts";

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

/** The dev server: the Rust-first routing, then "node" for anything passed on. */
async function devServer(rustUrl: string) {
  const handle = rustFirstMiddleware(rustUrl);
  const dev = await listen((req, res) => {
    void handle(req, res, () => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("node");
    });
  });
  servers.push(dev);
  return urlOf(dev);
}

/** A stand-in Rust server that echoes the path and cookie it was sent. */
async function rustServer() {
  const rust = await listen((req, res) => {
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    res.write(`${JSON.stringify({ path: req.url, cookie: req.headers.cookie })}\n`);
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
    expect(await (await fetch(`${dev}/api/v1/me`)).text()).toBe("node");
    expect(await (await fetch(`${dev}/sync/mutate`, { method: "POST" })).text()).toBe("node");
  });
});
