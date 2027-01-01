/**
 * Dev routing for the move to the Rust server (plan 09): the routes that moved go to Rust first,
 * and to the Node API (Vite's usual proxy) when Rust isn't running yet, e.g. while Cargo builds it
 * or on a machine without Cargo. Production does the same in Caddy.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import type { Plugin } from "vite";

/** Paths the Rust server answers. Each family moves here when its parity tests pass. */
export const RUST_ROUTES = ["/sync/bootstrap", "/sync/batch"];
/** WebSocket paths the Rust server answers. */
export const RUST_SOCKETS = ["/sync/ws"];

// Hop-by-hop headers, and ones fetch sets itself.
const SKIP = new Set(["host", "connection", "keep-alive", "transfer-encoding", "upgrade"]);

type Next = () => void;

export function rustFirstMiddleware(rustUrl: string, routes = RUST_ROUTES) {
  return async (req: IncomingMessage, res: ServerResponse, next: Next) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    if (req.method !== "GET" || !routes.includes(path)) return next();
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers))
      if (!SKIP.has(key) && value !== undefined)
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    let answer: Response;
    try {
      answer = await fetch(new URL(req.url ?? "/", rustUrl), { headers, redirect: "manual" });
    } catch {
      // Not listening: Node answers. A GET can always be asked again.
      return next();
    }
    const out: Record<string, string> = {};
    // fetch already decoded the body, so its length and encoding no longer hold.
    answer.headers.forEach((value, key) => {
      if (key !== "content-length" && key !== "content-encoding") out[key] = value;
    });
    res.writeHead(answer.status, out);
    if (answer.body) for await (const chunk of answer.body) res.write(chunk);
    res.end();
  };
}

/**
 * WebSocket upgrades for the paths that moved: the request goes on, byte for byte, to Rust, or to
 * Node when Rust isn't listening. Returns whether it took the upgrade.
 */
export function rustFirstUpgrade(rustUrl: string, nodeUrl: string, paths = RUST_SOCKETS) {
  return (req: IncomingMessage, client: Duplex, head: Buffer): boolean => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    if (!paths.includes(path)) return false;
    const forward = (target: string, otherwise: () => void) => {
      const { hostname, port } = new URL(target);
      const upstream = connect(Number(port), hostname);
      upstream.once("error", otherwise);
      upstream.once("connect", () => {
        upstream.off("error", otherwise);
        upstream.on("error", () => client.destroy());
        client.on("error", () => upstream.destroy());
        const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
        for (let i = 0; i < req.rawHeaders.length; i += 2)
          lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
        upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
    };
    forward(rustUrl, () => forward(nodeUrl, () => client.destroy()));
    return true;
  };
}

/** The Vite plugin: runs before Vite's proxy, so the routes that moved never reach Node first. */
export function rustFirst(rustUrl: string, nodeUrl: string): Plugin {
  return {
    name: "clyra-rust-first",
    apply: "serve",
    configureServer(server) {
      // Vite's proxy doesn't take these upgrades (vite.config.ts), so this is their only handler.
      const upgrade = rustFirstUpgrade(rustUrl, nodeUrl);
      server.httpServer?.on("upgrade", upgrade);
      const handle = rustFirstMiddleware(rustUrl);
      server.middlewares.use((req, res, next) => {
        handle(req, res, next).catch((err: unknown) => {
          // The answer broke off midway: end it, so the client sees a failed request.
          res.destroy(err instanceof Error ? err : undefined);
        });
      });
    },
  };
}
