/**
 * The parity suite's view of a server (plan 09 R1.8): it reaches the server under test only over
 * HTTP and WebSocket, at PARITY_URL. Data is set up through the Node commands in the database the
 * server uses, and sign-in is a session row with a cookie signed as Better Auth signs it, so the
 * same cases run unchanged against the Node server and the Rust one.
 *
 *   PARITY_URL        the server under test, e.g. http://localhost:3001
 *   DATABASE_URL      the database that server uses
 *   CLYRA_SECRET_KEY  that server's secret (cookies are signed with it)
 *
 * `node scripts/run.ts` starts both servers and runs the suite against each.
 */
import { createHmac, randomBytes } from "node:crypto";
import { createApiKey } from "@clyra/commands";
import { aWorld } from "@clyra/commands/testing";
import { createDb, schema } from "@clyra/db";
import { newId, type ServerMessage, SYNC_SCHEMA_VERSION } from "@clyra/domain";
import { eq, sql } from "drizzle-orm";
import WebSocket from "ws";

const target = process.env.PARITY_URL ?? "";
const databaseUrl = process.env.DATABASE_URL ?? "";
const secret = process.env.CLYRA_SECRET_KEY ?? "";

/** Whether a server to check was given. Without one every case is skipped. */
export const configured = Boolean(target && databaseUrl && secret);
/** The origin the server accepts sockets from: its own (CLYRA_URL is the server's address here). */
export const ORIGIN = configured ? new URL(target).origin : "";
export { SYNC_SCHEMA_VERSION };

let connection: ReturnType<typeof createDb> | undefined;
function database() {
  connection ??= createDb(databaseUrl);
  return connection;
}

/** A workspace to check against, built with the real commands. */
export function aWorkspace(name = "Parity") {
  return aWorld(database().db, name);
}

export type Workspace = Awaited<ReturnType<typeof aWorkspace>>;

/** A signed-in session for `userId`: the cookie to send, and the session's id. */
export async function signIn(
  userId: string,
  opts: { loginMethod?: string; expiresInMs?: number } = {},
) {
  const token = randomBytes(24).toString("base64url");
  const id = newId();
  await database()
    .db.insert(schema.session)
    .values({
      id,
      token,
      userId,
      loginMethod: opts.loginMethod ?? "email",
      expiresAt: new Date(Date.now() + (opts.expiresInMs ?? 3_600_000)),
    });
  return { id, token, cookie: cookieFor(token) };
}

/** Better Auth's session cookie: the token and its HMAC-SHA256 under the server's secret. */
export function cookieFor(token: string, key = secret) {
  const signature = createHmac("sha256", key).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

/** Ends a session the way the sessions API does: the row goes, and the servers are told. */
export async function revoke(sessionId: string) {
  const { db } = database();
  await db.delete(schema.session).where(eq(schema.session.id, sessionId));
  await db.execute(sql`select pg_notify('session_revoked', ${sessionId})`);
}

/** Restricts how people may sign in to a workspace (its security settings). */
export async function allowOnly(workspaceId: string, methods: string[]) {
  await database()
    .db.update(schema.workspace)
    .set({ security: { allowedLoginMethods: methods } } as never)
    .where(eq(schema.workspace.id, workspaceId));
}

/** Marks an issue done `days` ago, as if it had been closed then. */
export async function closedDaysAgo(issueId: string, days: number) {
  await database()
    .db.update(schema.issue)
    .set({ completedAt: new Date(Date.now() - days * 86_400_000) })
    .where(eq(schema.issue.id, issueId));
}

export type Answer = { status: number; headers: Headers; text: string };

/** A GET to the server under test, signed in with `cookie` when given. */
export async function get(path: string, cookie?: string): Promise<Answer> {
  const res = await fetch(target + path, { headers: cookie ? { cookie } : {} });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** Any request to the server under test, as a session (`cookie`) or with an API key (`key`). */
export async function send(
  method: string,
  path: string,
  opts: { cookie?: string; key?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Answer> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(target + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** A personal API key of `person` in `workspaceId`: the secret to send. */
export async function anApiKey(
  person: Workspace["owner"],
  workspaceId: string,
  scope: "read" | "write" | "admin" = "write",
) {
  const { secret } = await createApiKey(person.as, workspaceId, { label: "Parity", scope });
  return secret;
}

export const json = (a: Answer) => JSON.parse(a.text) as unknown;

/** The NDJSON lines of a bootstrap answer: the rows, then the meta line. */
export function ndjson(a: Answer) {
  const lines = a.text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  const meta = lines.at(-1)?.meta as Record<string, unknown>;
  const rows = lines.slice(0, -1) as { m: string; d: Record<string, unknown> }[];
  return { rows, meta };
}

export const idsOf = (rows: { m: string; d: Record<string, unknown> }[], model: string) =>
  rows.filter((r) => r.m === model).map((r) => r.d.id);

export type Socket = Awaited<ReturnType<typeof connect>>;

/**
 * Opens `/sync/ws` and collects what arrives. Resolves once it is open, or with the HTTP status
 * the upgrade was refused with.
 */
export function connect(opts: {
  workspaceId: string;
  cookie?: string;
  cursor?: number | string;
  schemaVersion?: number;
  origin?: string;
}) {
  const q = new URLSearchParams({
    workspaceId: opts.workspaceId,
    cursor: String(opts.cursor ?? 0),
    schemaVersion: String(opts.schemaVersion ?? SYNC_SCHEMA_VERSION),
  });
  const headers: Record<string, string> = { origin: opts.origin ?? ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  const ws = new WebSocket(`${target.replace(/^http/, "ws")}/sync/ws?${q}`, { headers });
  const seen: ServerMessage[] = [];
  const waiters = new Set<() => void>();
  ws.on("message", (raw) => {
    seen.push(JSON.parse(String(raw)) as ServerMessage);
    for (const w of waiters) w();
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.on("close", (code, reason) => resolve({ code, reason: String(reason) })),
  );
  const outcome = new Promise<{ open: true } | { open: false; status: number }>((resolve) => {
    ws.on("open", () => resolve({ open: true }));
    ws.on("unexpected-response", (_req, res) => {
      resolve({ open: false, status: res.statusCode ?? 0 });
      res.resume();
    });
    ws.on("error", () => resolve({ open: false, status: 0 }));
  });

  /** The first message (from index `from` on) matching `pred`, within `ms`. */
  function next<T extends ServerMessage>(
    pred: (m: ServerMessage) => m is T,
    ms = 5000,
    from = 0,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const hit = seen.slice(from).find(pred);
        if (!hit) return;
        cleanup();
        resolve(hit);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`no matching message in ${ms} ms; saw ${JSON.stringify(seen)}`));
      }, ms);
      const cleanup = () => {
        clearTimeout(timer);
        waiters.delete(check);
      };
      waiters.add(check);
      check();
    });
  }

  return outcome.then((o) => ({
    ...o,
    seen,
    next,
    closed,
    close: () => ws.close(),
  }));
}

export const isDelta = (m: ServerMessage): m is Extract<ServerMessage, { t: "delta" }> =>
  m.t === "delta";
export const isPresence = (m: ServerMessage): m is Extract<ServerMessage, { t: "presence" }> =>
  m.t === "presence";
export const isReload = (m: ServerMessage): m is Extract<ServerMessage, { t: "reload" }> =>
  m.t === "reload";

/** Closes the suite's database connection (call from the last afterAll). */
export async function done() {
  await connection?.pool.end();
  connection = undefined;
}
