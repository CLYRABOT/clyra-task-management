import type { Auth } from "@clyra/auth";
import { CommandError, recordAuthEvent } from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import { parseUserAgent, SESSION_REVOKED_CHANNEL } from "@clyra/domain";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { requestInfo } from "../shared/request-info.ts";

/**
 * Your sign-in sessions (Settings → Security & access). Tokens never leave the server: the client
 * names a session by id, and the server looks the token up to revoke it through Better Auth, which
 * also drops it from the Redis session cache. A Postgres NOTIFY then tells every node to close that
 * session's open sync and collab sockets.
 */
// biome-ignore lint/suspicious/noExplicitAny: shares the app's Hono instance and its variables
export function sessionRoutes(api: Hono<any>, deps: { db: Database; auth: Auth }) {
  const { db, auth } = deps;

  const announce = async (ids: string[]) => {
    for (const id of ids)
      await db.execute(sql`select pg_notify(${SESSION_REVOKED_CHANNEL}, ${id})`);
  };

  api.get("/api/v1/me/sessions", async (c) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!current) throw new CommandError("not_found", "Session not found");
    const rows = await db
      .select({
        id: schema.session.id,
        ipAddress: schema.session.ipAddress,
        userAgent: schema.session.userAgent,
        createdAt: schema.session.createdAt,
        updatedAt: schema.session.updatedAt,
      })
      .from(schema.session)
      .where(
        and(eq(schema.session.userId, current.user.id), gt(schema.session.expiresAt, new Date())),
      )
      .orderBy(desc(schema.session.updatedAt));
    const sessions = rows
      .map((r) => {
        const ua = parseUserAgent(r.userAgent);
        return {
          id: r.id,
          current: r.id === current.session.id,
          label: ua.label,
          browser: ua.browser,
          os: ua.os,
          userAgent: r.userAgent,
          ipAddress: r.ipAddress,
          createdAt: r.createdAt.toISOString(),
          lastActiveAt: r.updatedAt.toISOString(),
        };
      })
      .sort((a, b) => Number(b.current) - Number(a.current));
    return c.json({ sessions });
  });

  api.delete("/api/v1/me/sessions/:id", async (c) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!current) throw new CommandError("not_found", "Session not found");
    const id = c.req.param("id");
    if (id === current.session.id)
      throw new CommandError("validation", "Use Log out to end this session");
    const [row] = await db
      .select({ token: schema.session.token })
      .from(schema.session)
      .where(and(eq(schema.session.id, id), eq(schema.session.userId, current.user.id)));
    if (!row) throw new CommandError("not_found", "Session not found");
    await auth.api.revokeSession({ headers: c.req.raw.headers, body: { token: row.token } });
    await announce([id]);
    await recordAuthEvent(db, {
      userId: current.user.id,
      type: "session.revoked",
      request: requestInfo(c),
      metadata: { sessionId: id },
    });
    return c.body(null, 204);
  });

  api.post("/api/v1/me/sessions/revoke-others", async (c) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!current) throw new CommandError("not_found", "Session not found");
    const others = await db
      .select({ id: schema.session.id })
      .from(schema.session)
      .where(eq(schema.session.userId, current.user.id));
    await auth.api.revokeOtherSessions({ headers: c.req.raw.headers });
    const ids = others.map((o) => o.id).filter((id) => id !== current.session.id);
    await announce(ids);
    if (ids.length)
      await recordAuthEvent(db, {
        userId: current.user.id,
        type: "session.revoked",
        request: requestInfo(c),
        metadata: { sessionIds: ids },
      });
    return c.json({ revoked: ids.length });
  });
}
