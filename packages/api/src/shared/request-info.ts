import type { RequestInfo } from "@clyra/commands";
import type { Context } from "hono";

/**
 * Where a request came from, for audit entries. The client IP is the first X-Forwarded-For hop
 * (what Better Auth records on sessions too), else the socket peer when nothing proxies the
 * request. Trusting only known proxies comes with the IP allowlist (E4).
 */
export function requestInfo(c: Context): RequestInfo {
  const headers = c.req.raw.headers;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  // @hono/node-server puts the Node request on c.env; other runtimes have no socket to read.
  const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming?.socket?.remoteAddress;
  return {
    ip: forwarded || headers.get("x-real-ip") || socket?.replace(/^::ffff:/, "") || null,
    userAgent: headers.get("user-agent")?.slice(0, 500) ?? null,
  };
}
