import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { loadRichDoc, richDocAccess, saveRichDoc, seedRichDoc } from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import { markdownToYUpdate, parseRichDocName } from "@clyra/richtext";
import { Hocuspocus } from "@hocuspocus/server";
import { eq } from "drizzle-orm";
import { type WebSocket, WebSocketServer } from "ws";
import * as Y from "yjs";
import { recordAuthors } from "../authors/index.ts";

type Logger = {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
};

/** The membership-check form of a connection: sign-in rules apply when it has a session. */
const whoOf = (c: Context) =>
  c.loginMethod === undefined
    ? c.principalId
    : { principalId: c.principalId, loginMethod: c.loginMethod };

/** Set at the WebSocket upgrade (session cookie), then per document in onAuthenticate. */
type Context = {
  principalId: string;
  /** The sign-in session behind the socket, so revoking it can close the socket. */
  sessionId: string | null;
  /** How that session signed in; undefined without a session (then no sign-in rules apply). */
  loginMethod?: string | null | undefined;
  workspaceId?: string;
  docKind?: "issue" | "project" | "initiative" | "document";
  docId?: string;
};

export const COLLAB_PATH = "/collab";

/**
 * Real-time rich text (design §5.6): Hocuspocus embedded in the web role, on the same HTTP server
 * and session as the rest of the app. One WebSocket per browser carries every open document.
 *
 * - The upgrade is authenticated with the session cookie (and the Origin checked, as for /sync/ws).
 * - Each document is authorized when opened: the user must see the issue; without edit rights the
 *   connection is read-only and Hocuspocus drops its changes.
 * - Documents load from `rich_doc`, or are seeded once from the issue's markdown description.
 * - Saves are debounced and go through the command layer, which also queues the markdown snapshot.
 */
export function createCollabService(deps: {
  db: Database;
  allowedOrigins: string[];
  authenticate: (
    headers: Headers,
  ) => Promise<
    string | { principalId: string; sessionId: string | null; loginMethod?: string | null } | null
  >;
  log: Logger;
  /** Debounce before persisting a changed document (ms). */
  debounceMs?: number;
  /** How often open connections are re-authorized (ms). 0 turns the sweep off. */
  recheckMs?: number;
}) {
  const { db, log } = deps;

  const hocuspocus = new Hocuspocus<Context>({
    quiet: true,
    debounce: deps.debounceMs ?? 2000,
    maxDebounce: 10_000,

    async onAuthenticate({ context, documentName, connectionConfig }) {
      const ref = parseRichDocName(documentName);
      const access = ref ? await richDocAccess(db, whoOf(context), ref) : null;
      // Same refusal for "no such document" and "not yours", so names can't be probed.
      if (!ref || !access) throw new Error("Document not found");
      connectionConfig.readOnly = !access.canWrite;
      return { ...context, workspaceId: access.workspaceId, docKind: ref.kind, docId: ref.id };
    },

    async onLoadDocument({ document, documentName, context }) {
      const stored = await loadRichDoc(db, documentName);
      if (stored) {
        Y.applyUpdate(document, stored);
        return document;
      }
      if (!context.docId || !context.workspaceId) throw new Error("Document not authorized");
      // First open: seed from the markdown copy (descriptions written before rich text, or via
      // the API). Projects created with a description already have their document.
      if (context.docKind === "document") {
        const [doc] = await db
          .select({ md: schema.document.contentMd })
          .from(schema.document)
          .where(eq(schema.document.id, context.docId));
        const state = await seedRichDoc(db, {
          name: documentName,
          workspaceId: context.workspaceId,
          state: markdownToYUpdate(doc?.md ?? ""),
        });
        Y.applyUpdate(document, state);
        return document;
      }
      const owner =
        context.docKind === "project"
          ? schema.project
          : context.docKind === "initiative"
            ? schema.initiative
            : schema.issue;
      const [row] = await db
        .select({ description: owner.description })
        .from(owner)
        .where(eq(owner.id, context.docId));
      const state = await seedRichDoc(db, {
        name: documentName,
        workspaceId: context.workspaceId,
        state: markdownToYUpdate(row?.description ?? ""),
      });
      Y.applyUpdate(document, state);
      return document;
    },

    // Author names (DOC19): the server, not the browser, says whose client wrote a change.
    async onChange({ document, update, connection }) {
      const context = connection?.context as Context | undefined;
      if (context?.docKind !== "document" || !context.principalId) return;
      recordAuthors(document, update, context.principalId);
    },

    async onStoreDocument({ document, documentName, lastContext }) {
      const ref = parseRichDocName(documentName);
      if (!ref || !lastContext?.workspaceId) return;
      await saveRichDoc(
        { db, principalId: lastContext.principalId },
        {
          name: documentName,
          workspaceId: lastContext.workspaceId,
          state: Y.encodeStateAsUpdate(document),
        },
      );
    },
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 10 * 1024 * 1024 });
  let accepting = true;

  /**
   * Access is checked when a document opens, but it can be lost while it stays open: a member is
   * suspended or leaves, or is removed from a private team. Re-check every open connection now and
   * then: close the ones that lost access and make read-only the ones that lost edit rights.
   */
  async function recheckAccess() {
    for (const [name, document] of hocuspocus.documents) {
      const ref = parseRichDocName(name);
      const byPrincipal = new Map<string, Promise<{ canWrite: boolean } | null>>();
      for (const conn of document.getConnections()) {
        const context = conn.context as Context;
        const key = `${context.principalId}:${context.loginMethod}`;
        let access = byPrincipal.get(key);
        if (!access) {
          access = ref
            ? richDocAccess(db, whoOf(context), ref).catch(() => ({ canWrite: false }))
            : Promise.resolve(null);
          byPrincipal.set(key, access);
        }
        const now = await access;
        if (!now) conn.close({ code: 4403, reason: "Forbidden" } as CloseEvent);
        else if (!now.canWrite) conn.readOnly = true;
      }
    }
  }
  const recheckMs = deps.recheckMs ?? 30_000;
  let recheckRunning = false;
  const recheckTimer =
    recheckMs > 0
      ? setInterval(() => {
          if (recheckRunning) return;
          recheckRunning = true;
          recheckAccess()
            .catch((err) => log.warn({ err }, "collab access recheck failed"))
            .finally(() => {
              recheckRunning = false;
            });
        }, recheckMs)
      : null;
  recheckTimer?.unref();

  return {
    hocuspocus,

    attach(server: Server) {
      server.on("upgrade", async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        const url = new URL(req.url ?? "/", "http://local");
        if (url.pathname !== COLLAB_PATH) return;
        const reject = (status: number, text: string) =>
          socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
        if (!accepting) return reject(503, "Service Unavailable");
        const origin = req.headers.origin;
        if (origin && !deps.allowedOrigins.includes(origin)) return reject(403, "Forbidden");
        try {
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers))
            if (typeof v === "string") headers.set(k, v);
          const raw = await deps.authenticate(headers);
          if (!raw) return reject(401, "Unauthorized");
          const who = typeof raw === "string" ? { principalId: raw, sessionId: null } : raw;
          wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
            const request = new Request(new URL(req.url ?? "/", "http://local"), { headers });
            const conn = hocuspocus.handleConnection(ws, request, {
              principalId: who.principalId,
              sessionId: who.sessionId,
              loginMethod: who.loginMethod,
            });
            ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
              const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
              conn.handleMessage(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
            });
            ws.on("pong", () => conn.touch());
            ws.on("close", (code: number, reason: Buffer) =>
              conn.handleClose({ code, reason: reason.toString() } as CloseEvent),
            );
            ws.on("error", (err: Error) => log.warn({ err }, "collab socket error"));
          });
        } catch (err) {
          log.error({ err }, "collab upgrade failed");
          reject(500, "Internal Server Error");
        }
      });
    },

    connections: () => hocuspocus.getConnectionsCount(),

    /** Re-authorize open connections now (tests; the timer does it in production). */
    recheckAccess,

    /** Close every document connection opened with a session that was just revoked. */
    closeSession(sessionId: string) {
      for (const document of hocuspocus.documents.values())
        for (const conn of document.getConnections())
          if ((conn.context as Context).sessionId === sessionId)
            conn.close({ code: 4401, reason: "Session revoked" } as CloseEvent);
    },

    /** Stop accepting, close connections and persist every pending change. */
    async stop() {
      accepting = false;
      if (recheckTimer) clearInterval(recheckTimer);
      await hocuspocus.destroy();
      wss.close();
    },
  };
}

export type CollabService = ReturnType<typeof createCollabService>;
