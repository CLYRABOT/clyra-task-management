/**
 * Dev routing for the move to the Rust server (plan 09): the routes that moved go to Rust first,
 * and to the Node API (Vite's usual proxy) when Rust isn't running yet, e.g. while Cargo builds it
 * or on a machine without Cargo. Production does the same in Caddy.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

/** Paths the Rust server answers. Each family moves here when its parity tests pass. */
export const RUST_ROUTES = ["/sync/bootstrap", "/sync/batch"];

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

/** The Vite plugin: runs before Vite's proxy, so the routes that moved never reach Node first. */
export function rustFirst(rustUrl: string): Plugin {
  return {
    name: "clyra-rust-first",
    apply: "serve",
    configureServer(server) {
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
